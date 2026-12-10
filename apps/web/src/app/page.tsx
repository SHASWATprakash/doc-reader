import { redirect } from "next/navigation";
import { Workspace } from "../components/Workspace";
import { getServerUser } from "../lib/serverAuth";

export default async function HomePage() {
  const user = await getServerUser();
  if (user === null) redirect("/login");
  return <Workspace user={user} />;
}
