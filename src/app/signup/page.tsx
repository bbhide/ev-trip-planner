import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { currentUser } from "@/lib/auth";
import { sharedReturnPath } from "@/lib/sharing";

export default async function SignupPage({ searchParams }: PageProps<"/signup">) {
  const next = sharedReturnPath((await searchParams).next);
  if (await currentUser()) redirect(next ?? "/");
  return (
    <div className="auth">
      <header className="hero">
        <p className="hello">Charge Yatra</p>
        <h1>Create your account</h1>
        <p>Next you add your car, so every plan starts from its real range.</p>
      </header>
      <AuthForm mode="signup" next={next} />
    </div>
  );
}
