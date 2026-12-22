import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie — Food, sorted",
  description:
    "Find dishes that fit your diet, allergies and budget. Browse real menus or chat with Twiggy Genie.",
};

export const viewport: Viewport = {
  themeColor: "#fff9ed",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
