import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { currentUser } from "@/lib/auth";

export default async function SignupPage() {
  if (await currentUser()) redirect("/");
  return (
    <div className="auth">
      <h1>Create your account</h1>
      <p className="muted">Next you will add your car, so every plan starts from its real range.</p>
      <AuthForm mode="signup" />
    </div>
  );
}
