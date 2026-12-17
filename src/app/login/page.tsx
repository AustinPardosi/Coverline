import type { Metadata } from "next";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · Coverline" };

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in to Coverline</CardTitle>
          <CardDescription>Policy administration for Startup Liability. Test mode: no real money moves.</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm />
        </CardContent>
        <CardFooter className="flex-col items-start gap-1 text-xs text-muted-foreground">
          <p>Demo logins (password {DEMO_PASSWORD}):</p>
          <p>Broker: {DEMO_BROKER_EMAIL}</p>
          <p>Policyholder: {DEMO_POLICYHOLDER_EMAIL} (Acme Robotics Inc.)</p>
        </CardFooter>
      </Card>
    </main>
  );
}
