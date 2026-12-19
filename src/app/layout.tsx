import type { Metadata } from "next";
import { Header } from "@/components/Header";
import { getServerSession } from "@/lib/auth";
import "./globals.css";

export const metadata: Metadata = {
  title: "Relay — AI Chat Handoff Briefs",
  description:
    "Move conversations across any AI chat app with structured, verified handoff briefs.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getServerSession();

  return (
    <html lang="en">
      <body>
        <Header user={user} />
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
