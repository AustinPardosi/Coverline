import { redirect } from "next/navigation";
import { getSession, homeFor } from "@/server/auth/session";

export default async function Home() {
  const session = await getSession();
  redirect(session.role ? homeFor(session.role) : "/login");
}
