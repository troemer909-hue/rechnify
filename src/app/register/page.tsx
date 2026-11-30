"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { signIn } from "next-auth/react";

export default function RegisterPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();

    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name: name || undefined }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(result.error ?? "Das Konto konnte nicht erstellt werden.");
        return;
      }

      const login = await signIn("credentials", { email, password, redirect: false });
      if (!login || login.error) {
        const callbackUrl = new URLSearchParams(window.location.search).get("callbackUrl");
        const query = callbackUrl ? `?callbackUrl=${encodeURIComponent(callbackUrl)}` : "";
        router.replace(`/login${query}`);
        return;
      }
      const requestedDestination = new URLSearchParams(window.location.search).get("callbackUrl");
      const destination =
        requestedDestination?.startsWith("/") && !requestedDestination.startsWith("//")
          ? requestedDestination
          : "/app";
      router.replace(destination);
      router.refresh();
    } catch {
      setError("Die Registrierung ist gerade nicht möglich. Bitte versuche es erneut.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-background px-4 py-12">
      {/* Logo */}
      <div className="flex items-center justify-center">
        <Image
          src="/logo.webp"
          alt="EInvoify"
          width={200}
          height={56}
          priority
          className="h-11 w-auto dark:hidden"
        />
        <Image
          src="/logo-white.webp"
          alt="EInvoify"
          width={200}
          height={56}
          priority
          className="hidden h-11 w-auto dark:block"
        />
      </div>

      {/* Card */}
      <section className="w-full max-w-sm rounded-2xl border bg-card p-8 shadow-sm">
        <h1 className="font-heading text-2xl font-normal tracking-tight text-card-foreground">
          Konto erstellen
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Starten Sie jetzt mit ZUGFeRD-Rechnungen.
        </p>

        <form onSubmit={submit} className="mt-7 space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="name" className="block text-sm font-medium text-foreground">
              Firmenname{" "}
              <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <input
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              maxLength={120}
              placeholder="Muster GmbH"
              className="w-full rounded-lg border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="email" className="block text-sm font-medium text-foreground">
              E-Mail-Adresse
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              placeholder="ihre@firma.de"
              className="w-full rounded-lg border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="block text-sm font-medium text-foreground">
              Passwort
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              required
              placeholder="Mindestens 8 Zeichen"
              className="w-full rounded-lg border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {pending ? "Konto wird erstellt …" : "Konto erstellen"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          Bereits registriert?{" "}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Anmelden
          </Link>
        </p>
      </section>
    </main>
  );
}
