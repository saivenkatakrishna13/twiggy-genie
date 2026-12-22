import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";

const authFixture = `
  create role authenticated;
  create role anon;
  create schema auth;
  grant usage on schema auth to authenticated, anon;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
  $$;
  create table auth.users (
    instance_id uuid, id uuid primary key, aud text, role text, email text,
    encrypted_password text, email_confirmed_at timestamptz,
    raw_app_meta_data jsonb, raw_user_meta_data jsonb,
    created_at timestamptz, updated_at timestamptz
  );
`;

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const MIGRATIONS = [
  "supabase/migrations/20261221000000_create_profiles.sql",
  "supabase/migrations/20261222000000_create_catalogue.sql",
  "supabase/migrations/20261223000000_create_cart.sql",
  "supabase/migrations/20261224000000_create_orders.sql",
  "supabase/migrations/20261225000000_create_chat.sql",
];

type RpcOut = Record<string, unknown> & { ok?: boolean; code?: string };
const databases: PGlite[] = [];

afterEach(async () => {
  while (databases.length > 0) {
    await databases.pop()!.close();
  }
});

async function setupDatabase(): Promise<PGlite> {
  const db = new PGlite();
  databases.push(db);
  await db.exec(authFixture);
  for (const file of MIGRATIONS) {
    await db.exec(await readFile(file, "utf8"));
  }
  for (const userId of [USER_A, USER_B]) {
    await db.query("insert into auth.users (id, email) values ($1, $2)", [
      userId,
      `${userId.slice(0, 4)}@example.test`,
    ]);
  }
  return db;
}

async function asAuthenticated<T>(
  db: PGlite,
  userId: string | null,
  fn: () => Promise<T>,
): Promise<T> {
  await db.exec("begin");
  try {
    if (userId) {
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    } else {
      await db.query("select set_config('request.jwt.claim.sub', '', true)");
    }
    await db.exec("set local role authenticated");
    const result = await fn();
    await db.exec("commit");
    return result;
  } catch (error) {
    await db.exec("rollback").catch(() => {});
    throw error;
  }
}

async function rpc(db: PGlite, userId: string | null, name: string, args: unknown[]): Promise<RpcOut> {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(", ");
  return asAuthenticated(db, userId, async () => {
    const result = await db.query<{ result: RpcOut }>(
      `select public.${name}(${placeholders}) as result`,
      args,
    );
    return result.rows[0].result;
  });
}

async function begin(
  db: PGlite,
  userId: string | null,
  conversationId: string | null,
  clientMessageId: string | null,
  content: string,
) {
  return rpc(db, userId, "begin_chat_turn", [conversationId, clientMessageId, content]);
}

const CONFIRMATION_A = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
const CONFIRMATION_B = "zyxwvutsrqponmlkjihgfedcba9876543210GFEDCBA";

describe("chat migration and RPCs", () => {
  it("creates turns, deduplicates client message ids and isolates owners", async () => {
    const db = await setupDatabase();
    const first = await begin(db, USER_A, null, "msg-1", "Find veg food");
    expect(first.ok).toBe(true);
    expect(first.duplicate).toBe(false);
    const conversationId = first.conversation_id as string;
    const messageId = first.message_id as string;

    const appended = await rpc(db, USER_A, "append_chat_assistant_message", [
      conversationId,
      messageId,
      "Here are safe options.",
    ]);
    expect(appended.ok).toBe(true);

    const duplicate = await begin(db, USER_A, null, "msg-1", "Find veg food");
    expect(duplicate).toMatchObject({
      ok: true,
      duplicate: true,
      conversation_id: conversationId,
      message_id: messageId,
      assistant_content: "Here are safe options.",
    });

    const foreign = await begin(db, USER_B, conversationId, "msg-2", "Hello");
    expect(foreign).toMatchObject({ ok: false, code: "conversation_not_found" });

    const unauthenticated = await begin(db, null, null, "msg-3", "Hello");
    expect(unauthenticated).toMatchObject({ ok: false, code: "unauthenticated" });

    const invalid = await begin(db, USER_A, null, "bad id!", "Hello");
    expect(invalid).toMatchObject({ ok: false, code: "invalid_payload" });

    // RLS shows only the owner's conversation and messages.
    const rowsA = await asAuthenticated(db, USER_A, async () =>
      (await db.query<{ id: string }>("select id from public.conversations")).rows,
    );
    expect(rowsA.map((row) => row.id)).toEqual([conversationId]);
    const rowsB = await asAuthenticated(db, USER_B, async () =>
      (await db.query<{ id: string }>("select id from public.conversations")).rows,
    );
    expect(rowsB).toEqual([]);

    // Direct writes are denied; only read access is granted.
    await expect(
      asAuthenticated(db, USER_A, async () =>
        db.query("insert into public.chat_messages (conversation_id, user_id, role, content) values ($1, $2, 'user', 'forged')", [
          conversationId,
          USER_A,
        ]),
      ),
    ).rejects.toThrow();
    await expect(
      asAuthenticated(db, USER_A, async () =>
        db.query("select count(*) from public.chat_pending_actions"),
      ),
    ).rejects.toThrow();

    // Assistant replies cannot be attached to another user's conversation.
    const foreignAppend = await rpc(db, USER_B, "append_chat_assistant_message", [
      conversationId,
      messageId,
      "Forged reply",
    ]);
    expect(foreignAppend).toMatchObject({ ok: false, code: "conversation_not_found" });
  });

  it("saves, supersedes, claims exactly once, finishes and cancels pending approvals", async () => {
    const db = await setupDatabase();
    const turn = await begin(db, USER_A, null, "approval-turn", "Preview order");
    const conversationId = turn.conversation_id as string;
    const summaryA = { total_inr: 200, note: "first" };
    const summaryB = { total_inr: 2001, note: "second" };

    const savedA = await rpc(db, USER_A, "save_chat_pending_action", [
      conversationId,
      "order_approval",
      CONFIRMATION_A,
      200,
      summaryA,
    ]);
    expect(savedA.ok).toBe(true);
    const savedB = await rpc(db, USER_A, "save_chat_pending_action", [
      conversationId,
      "order_approval",
      CONFIRMATION_B,
      2001,
      summaryB,
    ]);
    expect(savedB.ok).toBe(true);

    const invalidConfirmation = await rpc(db, USER_A, "save_chat_pending_action", [
      conversationId,
      "order_approval",
      "short",
      100,
      {},
    ]);
    expect(invalidConfirmation).toMatchObject({ ok: false, code: "invalid_payload" });

    const foreignSave = await rpc(db, USER_B, "save_chat_pending_action", [
      conversationId,
      "order_approval",
      CONFIRMATION_A,
      100,
      {},
    ]);
    expect(foreignSave).toMatchObject({ ok: false, code: "conversation_not_found" });

    const claimed = await rpc(db, USER_A, "claim_chat_pending_action", [conversationId]);
    expect(claimed.ok).toBe(true);
    const action = claimed.action as Record<string, unknown>;
    expect(action).toMatchObject({
      kind: "order_approval",
      confirmation_id: CONFIRMATION_B,
      total_inr: 2001,
      summary: summaryB,
    });

    // A second claim sees no pending action, even with a different user id.
    const secondClaim = await rpc(db, USER_A, "claim_chat_pending_action", [conversationId]);
    expect(secondClaim).toMatchObject({ ok: false, code: "no_pending_action" });
    const foreignClaim = await rpc(db, USER_B, "claim_chat_pending_action", [conversationId]);
    expect(foreignClaim).toMatchObject({ ok: false, code: "conversation_not_found" });

    const finished = await rpc(db, USER_A, "finish_chat_pending_action", [
      action.id,
      "consumed",
    ]);
    expect(finished.ok).toBe(true);
    const finishedAgain = await rpc(db, USER_A, "finish_chat_pending_action", [
      action.id,
      "consumed",
    ]);
    expect(finishedAgain).toMatchObject({ ok: false, code: "pending_action_not_found" });
    const foreignFinish = await rpc(db, USER_B, "finish_chat_pending_action", [
      action.id,
      "cancelled",
    ]);
    expect(foreignFinish).toMatchObject({ ok: false, code: "pending_action_not_found" });

    // Save a new pending action and cancel it with a non-approval turn.
    const savedC = await rpc(db, USER_A, "save_chat_pending_action", [
      conversationId,
      "second_approval",
      CONFIRMATION_A,
      2001,
      summaryB,
    ]);
    expect(savedC.ok).toBe(true);
    const cancelled = await rpc(db, USER_A, "cancel_chat_pending_actions", [conversationId]);
    expect(cancelled.ok).toBe(true);
    const afterCancel = await rpc(db, USER_A, "claim_chat_pending_action", [conversationId]);
    expect(afterCancel).toMatchObject({ ok: false, code: "no_pending_action" });
    const foreignCancel = await rpc(db, USER_B, "cancel_chat_pending_actions", [conversationId]);
    expect(foreignCancel).toMatchObject({ ok: false, code: "conversation_not_found" });
  });
});
