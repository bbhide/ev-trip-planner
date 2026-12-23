import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { currentUser } from "@/lib/auth";
import { sharedReturnPath } from "@/lib/sharing";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const next = sharedReturnPath((await searchParams).next);
  if (await currentUser()) redirect(next ?? "/");
  return (
    <div className="auth">
      <header className="hero">
        <p className="hello">Charge Yatra</p>
        <h1>Sign in to plan your drive</h1>
        <p>Your car, your usual trip brief and your saved trips are kept with your account.</p>
      </header>
      <AuthForm mode="signin" next={next} />
    </div>
  );
}
