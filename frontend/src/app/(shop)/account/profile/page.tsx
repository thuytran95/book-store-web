import type { Metadata } from "next";
import { ProfileForm } from "@/features/account/components/profile-form";

export const metadata: Metadata = { title: "Hồ sơ của tôi" };

export default function ProfilePage() {
  return (
    <div className="grid gap-4">
      <h1 className="text-xl font-bold">Hồ sơ</h1>
      <section className="rounded-xl border bg-card p-6 text-card-foreground shadow-sm">
        <ProfileForm />
      </section>
    </div>
  );
}
