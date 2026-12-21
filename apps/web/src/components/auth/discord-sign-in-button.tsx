"use client";

import * as React from "react";
import { LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";

export function buildDiscordLoginUrl(redirectTo?: string | null): string {
  if (!redirectTo || redirectTo === "/") {
    return "/api/auth/discord";
  }
  return `/api/auth/discord?redirectTo=${encodeURIComponent(redirectTo)}`;
}

export function DiscordSignInButton({ redirectTo }: { redirectTo?: string | null }) {
  const [submitting, setSubmitting] = React.useState(false);

  const handleSignIn = () => {
    if (submitting) return;
    setSubmitting(true);
    window.location.assign(buildDiscordLoginUrl(redirectTo));
  };

  return (
    <Button
      type="button"
      variant="accent"
      size="lg"
      className="w-full"
      loading={submitting}
      loadingText="Redirecting to Discord..."
      onClick={handleSignIn}
      aria-describedby="discord-signin-note"
    >
      <LogIn className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>Sign in with Discord</span>
    </Button>
  );
}
