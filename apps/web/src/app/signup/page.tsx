import { redirect } from "next/navigation";
import { AuthForm } from "../../components/AuthForm";
import { getServerUser } from "../../lib/serverAuth";

export default async function SignupPage() {
  if (await getServerUser()) redirect("/");
  return <AuthForm mode="signup" />;
}
