import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { currentUser } from "@/lib/auth";

export default async function LoginPage() {
  if (await currentUser()) redirect("/");
  return (
    <div className="auth">
      <h1>Sign in to plan your drive</h1>
      <p className="muted">Your car and travel preferences are kept with your account.</p>
      <AuthForm mode="signin" />
    </div>
  );
}
