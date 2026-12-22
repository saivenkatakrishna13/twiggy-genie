import { randomUUID } from "node:crypto";

export const FAKE_SUPABASE_URL = "https://test.supabase.co";
export const FAKE_PUBLISHABLE_KEY = "sb_publishable_fake_key_1234567890";
export const FAKE_SECRET_KEY = "sb_secret_fake_key_1234567890";

export type FakeUserRecord = {
  id: string;
  email: string;
  password: string;
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
  email_confirmed_at: string;
  created_at: string;
  updated_at: string;
};

export type FakeProfileRow = {
  id: string;
  city: string | null;
  address: string | null;
  diet: string | null;
  allergens: string[];
  default_budget_inr: number | null;
  updated_at: string;
};

export type FakeRestaurantRow = {
  id: string;
  name: string;
  city: string;
  city_normalized: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

export type FakeDishRow = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price_inr: number;
  prep_minutes: number;
  rating: number;
};

export type FakeCartRow = {
  id: string;
  user_id: string;
  restaurant_id: string | null;
  explicit_budget_inr: number | null;
  request_diet: string | null;
  request_allergens: string[];
  request_vegetarian_only: boolean;
  version: number;
};

export type FakeCartItemRow = {
  cart_id: string;
  user_id: string;
  dish_id: string;
  quantity: number;
};

export type FakeTokenRecord = {
  userId: string;
  expiresAt: number;
};

export type FakeCall = {
  method: string;
  path: string;
  search: string;
  headers: Headers;
  body: unknown;
};

export type FakeSupabaseState = {
  users: Map<string, FakeUserRecord>;
  profiles: Map<string, FakeProfileRow>;
  restaurants: Map<string, FakeRestaurantRow>;
  dishes: Map<string, FakeDishRow>;
  carts: Map<string, FakeCartRow>;
  cartItems: FakeCartItemRow[];
  tokens: Map<string, FakeTokenRecord>;
  calls: FakeCall[];
  deletedUserIds: string[];
  adminCreateCount: number;
  adminDeleteCount: number;
  signInCount: number;
  profileUpsertCount: number;
  accessTokenCounter: number;
};

export type FakeRequestContext = {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
  token?: string;
  userId?: string;
  state: FakeSupabaseState;
};

export type FakeHandler = (
  context: FakeRequestContext,
) => Response | undefined | Promise<Response | undefined>;

export type FakeSupabaseOptions = {
  url?: string;
  publishableKey?: string;
  secretKey?: string;
  overrides?: Partial<{
    adminCreate: FakeHandler;
    signIn: FakeHandler;
    verify: FakeHandler;
    profileUpsert: FakeHandler;
    profileSelect: FakeHandler;
    restaurantSelect: FakeHandler;
    dishSelect: FakeHandler;
    cartMutation: FakeHandler;
    orderRpc: FakeHandler;
    chatHistory: FakeHandler;
    adminGetUser: FakeHandler;
    adminDelete: FakeHandler;
  }>;
};

export function publicUser(user: FakeUserRecord) {
  return {
    id: user.id,
    aud: "authenticated",
    role: "authenticated",
    email: user.email,
    email_confirmed_at: user.email_confirmed_at,
    app_metadata: user.app_metadata,
    user_metadata: user.user_metadata,
    created_at: user.created_at,
    updated_at: user.updated_at,
  };
}

function emptyProfile(id: string): FakeProfileRow {
  return {
    id,
    city: null,
    address: null,
    diet: null,
    allergens: [],
    default_budget_inr: null,
    updated_at: new Date().toISOString(),
  };
}

function normalizeFakeAllergens(items: unknown): string[] | null {
  if (!Array.isArray(items) || items.some((item) => typeof item !== "string")) {
    return null;
  }
  const unique = new Set(items.map((item) => (item as string).trim().toLowerCase()));
  return [...unique].sort();
}

function tokenFromHeaders(headers: Headers): string | undefined {
  const header = headers.get("authorization");
  if (!header) {
    return undefined;
  }
  const match = /^Bearer[ \t]+(\S+)$/i.exec(header);
  return match?.[1];
}

function errorBody(code: string, message: string) {
  return { code, message };
}

function hasKey(headers: Headers, key: string): boolean {
  return (
    headers.get("apikey") === key &&
    headers.get("authorization") === `Bearer ${key}`
  );
}

function parseBody(init?: RequestInit): unknown {
  const raw = init?.body;
  if (typeof raw !== "string" || raw.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function createFakeSupabase(options: FakeSupabaseOptions = {}) {
  const url = options.url ?? FAKE_SUPABASE_URL;
  const publishableKey = options.publishableKey ?? FAKE_PUBLISHABLE_KEY;
  const secretKey = options.secretKey ?? FAKE_SECRET_KEY;
  const baseOrigin = new URL(url).origin;
  const overrides = options.overrides ?? {};

  const state: FakeSupabaseState = {
    users: new Map(),
    profiles: new Map(),
    restaurants: new Map(),
    dishes: new Map(),
    carts: new Map(),
    cartItems: [],
    tokens: new Map(),
    calls: [],
    deletedUserIds: [],
    adminCreateCount: 0,
    adminDeleteCount: 0,
    signInCount: 0,
    profileUpsertCount: 0,
    accessTokenCounter: 0,
  };

  function addUser(input: {
    email?: string;
    password?: string;
    appMetadata?: Record<string, unknown>;
    userMetadata?: Record<string, unknown>;
  } = {}): FakeUserRecord {
    const now = new Date().toISOString();
    const user: FakeUserRecord = {
      id: randomUUID(),
      email: input.email ?? `seed-${randomUUID()}@eval.example.test`,
      password: input.password ?? `seed-password-${randomUUID()}`,
      app_metadata: input.appMetadata ?? { provider: "email", providers: ["email"] },
      user_metadata: input.userMetadata ?? {},
      email_confirmed_at: now,
      created_at: now,
      updated_at: now,
    };
    state.users.set(user.id, user);
    state.profiles.set(user.id, emptyProfile(user.id));
    return user;
  }

  function addRestaurant(row: FakeRestaurantRow): FakeRestaurantRow {
    const id = row.id;
    const cityNormalized =
      row.city_normalized ?? row.city.trim().replace(/\s+/g, " ").toLowerCase();
    const stored: FakeRestaurantRow = { ...row, city_normalized: cityNormalized };
    state.restaurants.set(id, stored);
    return stored;
  }

  function addDish(row: FakeDishRow): FakeDishRow {
    const stored: FakeDishRow = { ...row, allergens: [...row.allergens] };
    state.dishes.set(row.id, stored);
    return stored;
  }

  function setCart(row: FakeCartRow): FakeCartRow {
    const stored: FakeCartRow = { ...row, request_allergens: [...row.request_allergens] };
    state.carts.set(row.user_id, stored);
    return stored;
  }

  function addCartItem(row: FakeCartItemRow): FakeCartItemRow {
    const stored: FakeCartItemRow = { ...row };
    state.cartItems.push(stored);
    return stored;
  }

  function resolveToken(token: string | undefined): FakeUserRecord | undefined {
    if (!token) {
      return undefined;
    }
    const record = state.tokens.get(token);
    if (!record || record.expiresAt <= Date.now()) {
      return undefined;
    }
    return state.users.get(record.userId);
  }

  async function runOverride(
    handler: FakeHandler | undefined,
    context: FakeRequestContext,
  ): Promise<Response | undefined> {
    if (!handler) {
      return undefined;
    }
    const result = await handler(context);
    return result ?? undefined;
  }

  const fetchImpl: typeof fetch = async (input, init) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const requestUrl = new URL(rawUrl);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const body = parseBody(init);
    const token = tokenFromHeaders(headers);
    const context: FakeRequestContext = {
      method,
      url: requestUrl,
      headers,
      body,
      token,
      state,
    };
    state.calls.push({
      method,
      path: requestUrl.pathname,
      search: requestUrl.search,
      headers: new Headers(headers),
      body,
    });

    if (requestUrl.origin !== baseOrigin) {
      return Response.json(errorBody("unexpected_origin", "Unexpected origin"), { status: 400 });
    }

    const path = requestUrl.pathname;

    if (path === "/auth/v1/admin/users" && method === "POST") {
      if (!hasKey(headers, secretKey)) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: admin key required"), {
          status: 401,
        });
      }
      const override = await runOverride(overrides.adminCreate, context);
      if (override) {
        return override;
      }
      const attributes = (body ?? {}) as {
        email?: unknown;
        password?: unknown;
        email_confirm?: unknown;
        app_metadata?: unknown;
      };
      if (
        typeof attributes.email !== "string" ||
        typeof attributes.password !== "string" ||
        attributes.email_confirm !== true ||
        typeof attributes.app_metadata !== "object" ||
        attributes.app_metadata === null
      ) {
        return Response.json(errorBody("validation_failed", "Provider diagnostic: invalid user"), {
          status: 400,
        });
      }
      state.adminCreateCount += 1;
      const user = addUser({
        email: attributes.email,
        password: attributes.password,
        appMetadata: attributes.app_metadata as Record<string, unknown>,
      });
      return Response.json(publicUser(user));
    }

    const adminUserMatch = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(path);
    if (adminUserMatch && method === "GET") {
      if (!hasKey(headers, secretKey)) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: admin key required"), {
          status: 401,
        });
      }
      const userId = adminUserMatch[1];
      context.userId = userId;
      const override = await runOverride(overrides.adminGetUser, context);
      if (override) {
        return override;
      }
      const user = state.users.get(userId);
      if (!user) {
        return Response.json(errorBody("user_not_found", "Provider diagnostic: user not found"), {
          status: 404,
        });
      }
      return Response.json(publicUser(user));
    }

    if (adminUserMatch && method === "DELETE") {
      if (!hasKey(headers, secretKey)) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: admin key required"), {
          status: 401,
        });
      }
      const userId = adminUserMatch[1];
      context.userId = userId;
      state.adminDeleteCount += 1;
      const override = await runOverride(overrides.adminDelete, context);
      if (override) {
        return override;
      }
      const user = state.users.get(userId);
      if (!user) {
        return Response.json(errorBody("user_not_found", "Provider diagnostic: user not found"), {
          status: 404,
        });
      }
      state.deletedUserIds.push(userId);
      state.users.delete(userId);
      state.profiles.delete(userId);
      for (const [accessToken, record] of state.tokens) {
        if (record.userId === userId) {
          state.tokens.delete(accessToken);
        }
      }
      return Response.json({});
    }

    if (path === "/auth/v1/token" && method === "POST") {
      if (!hasKey(headers, publishableKey)) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const override = await runOverride(overrides.signIn, context);
      if (override) {
        return override;
      }
      const credentials = (body ?? {}) as { email?: unknown; password?: unknown };
      const user = [...state.users.values()].find(
        (candidate) =>
          candidate.email === credentials.email && candidate.password === credentials.password,
      );
      if (!user) {
        return Response.json(
          errorBody("invalid_credentials", "Provider diagnostic: invalid email or password"),
          { status: 400 },
        );
      }
      state.signInCount += 1;
      state.accessTokenCounter += 1;
      const accessToken = `access-token-${state.accessTokenCounter}-${randomUUID()}`;
      state.tokens.set(accessToken, {
        userId: user.id,
        expiresAt: Date.now() + 3600_000,
      });
      return Response.json({
        access_token: accessToken,
        token_type: "bearer",
        expires_in: 3600,
        refresh_token: "fake-refresh-token-must-not-leak",
        user: publicUser(user),
      });
    }

    if (path === "/auth/v1/user" && method === "GET") {
      if (headers.get("apikey") !== publishableKey) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const user = resolveToken(token);
      context.userId = user?.id;
      const override = await runOverride(overrides.verify, context);
      if (override) {
        return override;
      }
      if (!user) {
        return Response.json(errorBody("bad_jwt", "Provider diagnostic: invalid or expired token"), {
          status: 401,
        });
      }
      return Response.json(publicUser(user));
    }

    if (path === "/rest/v1/profiles" && method === "GET") {
      if (headers.get("apikey") !== publishableKey) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const user = resolveToken(token);
      if (!user) {
        return Response.json(errorBody("PGRST301", "Provider diagnostic: invalid bearer"), {
          status: 401,
        });
      }
      context.userId = user.id;
      const override = await runOverride(overrides.profileSelect, context);
      if (override) {
        return override;
      }
      const idFilter = requestUrl.searchParams.get("id");
      const requestedId = idFilter?.startsWith("eq.") ? idFilter.slice(3) : user.id;
      const row = requestedId === user.id ? state.profiles.get(user.id) : undefined;
      const accept = headers.get("accept") ?? "";
      if (accept.includes("application/vnd.pgrst.object+json")) {
        if (!row) {
          return Response.json(
            errorBody("PGRST116", "Provider diagnostic: zero rows returned"),
            { status: 406 },
          );
        }
        return Response.json(row);
      }
      return Response.json(row ? [row] : []);
    }

    if (path === "/rest/v1/profiles" && method === "POST") {
      if (headers.get("apikey") !== publishableKey) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const user = resolveToken(token);
      if (!user) {
        return Response.json(errorBody("PGRST301", "Provider diagnostic: invalid bearer"), {
          status: 401,
        });
      }
      context.userId = user.id;
      const override = await runOverride(overrides.profileUpsert, context);
      if (override) {
        return override;
      }
      const inputRow = Array.isArray(body) ? body[0] : body;
      if (typeof inputRow !== "object" || inputRow === null) {
        return Response.json(errorBody("22P02", "Provider diagnostic: invalid row"), { status: 400 });
      }
      const rowInput = inputRow as Record<string, unknown>;
      if (rowInput.id !== user.id) {
        return Response.json(
          errorBody("42501", "Provider diagnostic: new row violates row-level security policy"),
          { status: 403 },
        );
      }
      state.profileUpsertCount += 1;
      const existing = state.profiles.get(user.id) ?? emptyProfile(user.id);
      const next: FakeProfileRow = { ...existing, id: user.id };
      if ("city" in rowInput) next.city = rowInput.city as string | null;
      if ("address" in rowInput) next.address = rowInput.address as string | null;
      if ("diet" in rowInput) next.diet = rowInput.diet as string | null;
      if ("allergens" in rowInput) {
        const allergens = normalizeFakeAllergens(rowInput.allergens);
        if (!allergens) {
          return Response.json(errorBody("23514", "Provider diagnostic: invalid allergens"), {
            status: 400,
          });
        }
        next.allergens = allergens;
      }
      if ("default_budget_inr" in rowInput) {
        const budget = rowInput.default_budget_inr;
        if (budget !== null && (typeof budget !== "number" || !Number.isInteger(budget) || budget < 1 || budget > 100_000)) {
          return Response.json(errorBody("23514", "Provider diagnostic: invalid budget"), {
            status: 400,
          });
        }
        next.default_budget_inr = budget as number | null;
      }
      next.updated_at = new Date().toISOString();
      state.profiles.set(user.id, next);
      const accept = headers.get("accept") ?? "";
      return Response.json(
        accept.includes("application/vnd.pgrst.object+json") ? next : [next],
        { status: 200 },
      );
    }

    if (path === "/rest/v1/chat_messages" && method === "GET") {
      if (headers.get("apikey") !== publishableKey) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const user = resolveToken(token);
      if (!user) {
        return Response.json(errorBody("PGRST301", "Provider diagnostic: invalid bearer"), {
          status: 401,
        });
      }
      context.userId = user.id;
      const override = await runOverride(overrides.chatHistory, context);
      if (override) {
        return override;
      }
      return Response.json([]);
    }

    if ((path === "/rest/v1/restaurants" || path === "/rest/v1/dishes") && method === "GET") {
      if (headers.get("apikey") !== publishableKey) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const user = resolveToken(token);
      if (!user) {
        return Response.json(errorBody("PGRST301", "Provider diagnostic: invalid bearer"), {
          status: 401,
        });
      }
      context.userId = user.id;
      const isRestaurants = path === "/rest/v1/restaurants";
      const override = await runOverride(
        isRestaurants ? overrides.restaurantSelect : overrides.dishSelect,
        context,
      );
      if (override) {
        return override;
      }

      const source = isRestaurants
        ? ([...state.restaurants.values()] as unknown as Record<string, unknown>[])
        : ([...state.dishes.values()] as unknown as Record<string, unknown>[]);
      let rows = source.map((row) => ({ ...row }));

      const filterKeys = isRestaurants ? ["id", "city_normalized"] : ["id", "restaurant_id"];
      for (const key of filterKeys) {
        const value = requestUrl.searchParams.get(key);
        if (!value) continue;
        if (value.startsWith("eq.")) {
          const target = value.slice(3);
          rows = rows.filter((row) => row[key] === target);
        } else if (value.startsWith("in.(") && value.endsWith(")")) {
          const list = value
            .slice(4, -1)
            .split(",")
            .map((item) => item.replace(/^"|"$/g, ""));
          rows = rows.filter((row) => list.includes(String(row[key])));
        } else {
          return Response.json(errorBody("PGRST100", "Provider diagnostic: unsupported filter"), {
            status: 400,
          });
        }
      }

      const order = requestUrl.searchParams.get("order");
      if (order) {
        const [field, direction] = order.split(".");
        rows = [...rows].sort((a, b) => {
          const left = String(a[field] ?? "");
          const right = String(b[field] ?? "");
          const cmp = left < right ? -1 : left > right ? 1 : 0;
          return direction === "desc" ? -cmp : cmp;
        });
      }

      const limitRaw = requestUrl.searchParams.get("limit");
      if (limitRaw && /^\d+$/.test(limitRaw)) {
        rows = rows.slice(0, Number(limitRaw));
      }

      const select = requestUrl.searchParams.get("select");
      if (select) {
        const columns = select
          .split(",")
          .map((column) => column.trim())
          .filter((column) => column.length > 0);
        rows = rows.map((row) =>
          Object.fromEntries(columns.map((column) => [column, row[column]])),
        );
      }

      const accept = headers.get("accept") ?? "";
      if (accept.includes("application/vnd.pgrst.object+json")) {
        if (rows.length !== 1) {
          return Response.json(errorBody("PGRST116", "Provider diagnostic: expected one row"), {
            status: 406,
          });
        }
        return Response.json(rows[0]);
      }
      return Response.json(rows);
    }

    if ((path === "/rest/v1/carts" || path === "/rest/v1/cart_items") && method === "GET") {
      if (headers.get("apikey") !== publishableKey) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const user = resolveToken(token);
      if (!user) {
        return Response.json(errorBody("PGRST301", "Provider diagnostic: invalid bearer"), {
          status: 401,
        });
      }
      context.userId = user.id;
      const isCarts = path === "/rest/v1/carts";
      const source = isCarts
        ? ([...state.carts.values()] as unknown as Record<string, unknown>[])
        : (state.cartItems as unknown as Record<string, unknown>[]);
      let rows = source
        .filter((row) => row.user_id === user.id)
        .map((row) => ({ ...row }));
      const filterKeys = isCarts
        ? ["id", "user_id"]
        : ["cart_id", "user_id", "dish_id"];
      for (const key of filterKeys) {
        const value = requestUrl.searchParams.get(key);
        if (!value) continue;
        if (value.startsWith("eq.")) {
          const target = value.slice(3);
          rows = rows.filter((row) => row[key] === target);
        } else if (value.startsWith("in.(") && value.endsWith(")")) {
          const list = value
            .slice(4, -1)
            .split(",")
            .map((item) => item.replace(/^"|"$/g, ""));
          rows = rows.filter((row) => list.includes(String(row[key])));
        } else {
          return Response.json(errorBody("PGRST100", "Provider diagnostic: unsupported filter"), {
            status: 400,
          });
        }
      }
      const order = requestUrl.searchParams.get("order");
      if (order) {
        const [field, direction] = order.split(".");
        rows = [...rows].sort((a, b) => {
          const left = String(a[field] ?? "");
          const right = String(b[field] ?? "");
          const cmp = left < right ? -1 : left > right ? 1 : 0;
          return direction === "desc" ? -cmp : cmp;
        });
      }
      const limitRaw = requestUrl.searchParams.get("limit");
      if (limitRaw && /^\d+$/.test(limitRaw)) {
        rows = rows.slice(0, Number(limitRaw));
      }
      const select = requestUrl.searchParams.get("select");
      if (select) {
        const columns = select
          .split(",")
          .map((column) => column.trim())
          .filter((column) => column.length > 0);
        rows = rows.map((row) =>
          Object.fromEntries(columns.map((column) => [column, row[column]])),
        );
      }
      const accept = headers.get("accept") ?? "";
      if (accept.includes("application/vnd.pgrst.object+json")) {
        if (rows.length !== 1) {
          return Response.json(errorBody("PGRST116", "Provider diagnostic: expected one row"), {
            status: 406,
          });
        }
        return Response.json(rows[0]);
      }
      return Response.json(rows);
    }

    if (path.startsWith("/rest/v1/rpc/") && path !== "/rest/v1/rpc/apply_cart_mutation" && method === "POST") {
      if (headers.get("apikey") !== publishableKey) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const user = resolveToken(token);
      if (!user) {
        return Response.json(errorBody("PGRST301", "Provider diagnostic: invalid bearer"), {
          status: 401,
        });
      }
      context.userId = user.id;
      const override = await runOverride(overrides.orderRpc, context);
      if (override) {
        return override;
      }
      return Response.json(errorBody("PGRST202", "Provider diagnostic: function not found"), {
        status: 404,
      });
    }

    if (path === "/rest/v1/rpc/apply_cart_mutation" && method === "POST") {
      if (headers.get("apikey") !== publishableKey) {
        return Response.json(errorBody("no_authorization", "Provider diagnostic: publishable key required"), {
          status: 401,
        });
      }
      const user = resolveToken(token);
      if (!user) {
        return Response.json(errorBody("PGRST301", "Provider diagnostic: invalid bearer"), {
          status: 401,
        });
      }
      context.userId = user.id;
      const override = await runOverride(overrides.cartMutation, context);
      if (override) {
        return override;
      }
      return Response.json(errorBody("PGRST202", "Provider diagnostic: function not found"), {
        status: 404,
      });
    }

    return Response.json(errorBody("not_found", "Unexpected fake Supabase request"), {
      status: 404,
    });
  };

  return {
    fetch: fetchImpl,
    state,
    addUser,
    addRestaurant,
    addDish,
    setCart,
    addCartItem,
    url,
    publishableKey,
    secretKey,
  };
}
