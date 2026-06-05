import { createFileRoute, Outlet, redirect, Link, useNavigate } from "@tanstack/react-router";
import { supabase } from "@/lib/supabase";
import { useAuth, fetchProfile } from "@/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { LogOut, Users } from "lucide-react";

export const Route = createFileRoute("/_authenticated")({
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/login" });
    const profile = await fetchProfile(data.session.user.id);
    if (!profile || profile.status !== "aprovado") {
      throw redirect({ to: "/aguardando-aprovacao" });
    }
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { user, isAdmin, signOut } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Link to="/dashboard" className="text-lg font-semibold tracking-tight text-slate-100">
            Audit Fiscal
          </Link>
          <div className="flex items-center gap-4">
            {isAdmin && (
              <Link
                to="/admin/usuarios"
                className="flex items-center gap-1.5 text-sm text-slate-300 hover:text-slate-100"
              >
                <Users className="h-4 w-4" /> Usuários
              </Link>
            )}
            <span className="text-sm text-slate-400">{user?.email}</span>
            <Button
              variant="outline"
              size="sm"
              className="border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
              onClick={async () => {
                await signOut();
                navigate({ to: "/login" });
              }}
            >
              <LogOut className="mr-2 h-4 w-4" /> Sair
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8">
        <Outlet />
      </main>
    </div>
  );
}
