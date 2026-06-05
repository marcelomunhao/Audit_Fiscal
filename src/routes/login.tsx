import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { fetchProfile } from "@/auth/AuthProvider";
import { friendlyError } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2 } from "lucide-react";

export const Route = createFileRoute("/login")({
  component: LoginPage,
});

type Mode = "login" | "signup" | "forgot";

const loginSchema = z.object({
  email: z.string().email("Email inválido"),
  password: z.string().min(1, "Informe a senha"),
});

const signupSchema = z
  .object({
    nome: z.string().min(2, "Informe seu nome"),
    email: z.string().email("Email inválido"),
    password: z.string().min(8, "Mínimo 8 caracteres"),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Senhas não conferem",
    path: ["confirmPassword"],
  });

const forgotSchema = z.object({
  email: z.string().email("Email inválido"),
});

type LoginValues = z.infer<typeof loginSchema>;
type SignupValues = z.infer<typeof signupSchema>;
type ForgotValues = z.infer<typeof forgotSchema>;

function LoginPage() {
  const [mode, setMode] = useState<Mode>("login");

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <Card className="w-full max-w-[400px] border-slate-800 bg-slate-900">
        <CardHeader>
          <CardTitle className="text-center text-xl text-slate-100">Audit Fiscal</CardTitle>
          <p className="text-center text-sm text-slate-400">
            {mode === "login" && "Acesse com suas credenciais"}
            {mode === "signup" && "Crie sua conta para começar"}
            {mode === "forgot" && "Recupere sua senha por email"}
          </p>
        </CardHeader>
        <CardContent>
          {mode === "login" && <LoginForm onSwitch={setMode} />}
          {mode === "signup" && <SignupForm onSwitch={setMode} />}
          {mode === "forgot" && <ForgotForm onSwitch={setMode} />}
        </CardContent>
      </Card>
      <Link to="/" className="sr-only">home</Link>
    </div>
  );
}

// =============================================================
// LOGIN
// =============================================================

function LoginForm({ onSwitch }: { onSwitch: (m: Mode) => void }) {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = async (values: LoginValues) => {
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword(values);
      if (error) throw error;
      // Usuários pendentes/rejeitados ficam na tela de aguardo
      const profile = data.user ? await fetchProfile(data.user.id) : null;
      if (profile && profile.status !== "aprovado") {
        navigate({ to: "/aguardando-aprovacao" });
        return;
      }
      navigate({ to: "/dashboard" });
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
      <Field label="Email" id="email" type="email" autoComplete="email"
        register={form.register("email")} error={form.formState.errors.email?.message} />
      <Field label="Senha" id="password" type="password" autoComplete="current-password"
        register={form.register("password")} error={form.formState.errors.password?.message} />
      <Button type="submit" disabled={loading} className="w-full bg-blue-600 hover:bg-blue-500">
        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Entrar
      </Button>
      <div className="flex flex-col items-center gap-2 pt-2">
        <button
          type="button"
          onClick={() => onSwitch("forgot")}
          className="text-xs text-slate-400 hover:text-slate-200"
        >
          Esqueci minha senha
        </button>
        <p className="text-xs text-slate-400">
          Não tem conta?{" "}
          <button
            type="button"
            onClick={() => onSwitch("signup")}
            className="font-medium text-blue-400 hover:text-blue-300"
          >
            Cadastre-se
          </button>
        </p>
      </div>
    </form>
  );
}

// =============================================================
// SIGNUP
// =============================================================

function SignupForm({ onSwitch }: { onSwitch: (m: Mode) => void }) {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const form = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: { nome: "", email: "", password: "", confirmPassword: "" },
  });

  const onSubmit = async (values: SignupValues) => {
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: values.email,
        password: values.password,
        options: {
          data: { nome: values.nome },
        },
      });
      if (error) throw error;

      // Notifica os administradores sobre o novo cadastro (e-mail via SMTP)
      if (data.user) {
        supabase.functions
          .invoke("gestao-usuarios", {
            body: { action: "novo_cadastro", user_id: data.user.id },
          })
          .catch(() => {});
      }

      // Se o projeto exigir confirmação por email, session vem null
      if (!data.session) {
        toast.success(
          "Conta criada! Confirme seu email e aguarde a aprovação do administrador.",
          { duration: 8000 },
        );
        onSwitch("login");
        return;
      }
      // Cadastro entra como pendente até um administrador aprovar
      toast.success(
        `Cadastro recebido, ${values.nome.split(" ")[0]}! Aguarde a aprovação do administrador.`,
        { duration: 8000 },
      );
      navigate({ to: "/aguardando-aprovacao" });
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
      <Field label="Nome completo" id="nome" autoComplete="name"
        register={form.register("nome")} error={form.formState.errors.nome?.message} />
      <Field label="Email" id="email" type="email" autoComplete="email"
        register={form.register("email")} error={form.formState.errors.email?.message} />
      <Field label="Senha (mín. 8 caracteres)" id="password" type="password" autoComplete="new-password"
        register={form.register("password")} error={form.formState.errors.password?.message} />
      <Field label="Confirmar senha" id="confirmPassword" type="password" autoComplete="new-password"
        register={form.register("confirmPassword")} error={form.formState.errors.confirmPassword?.message} />
      <Button type="submit" disabled={loading} className="w-full bg-blue-600 hover:bg-blue-500">
        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Criar conta
      </Button>
      <p className="text-center text-xs text-slate-400 pt-2">
        Já tem conta?{" "}
        <button
          type="button"
          onClick={() => onSwitch("login")}
          className="font-medium text-blue-400 hover:text-blue-300"
        >
          Entrar
        </button>
      </p>
    </form>
  );
}

// =============================================================
// FORGOT
// =============================================================

function ForgotForm({ onSwitch }: { onSwitch: (m: Mode) => void }) {
  const [loading, setLoading] = useState(false);
  const form = useForm<ForgotValues>({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = async (values: ForgotValues) => {
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(values.email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      toast.success("Email de recuperação enviado.");
      onSwitch("login");
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
      <Field label="Email" id="email" type="email" autoComplete="email"
        register={form.register("email")} error={form.formState.errors.email?.message} />
      <Button type="submit" disabled={loading} className="w-full bg-blue-600 hover:bg-blue-500">
        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Enviar link de recuperação
      </Button>
      <p className="text-center text-xs text-slate-400 pt-2">
        Lembrou?{" "}
        <button
          type="button"
          onClick={() => onSwitch("login")}
          className="font-medium text-blue-400 hover:text-blue-300"
        >
          Voltar ao login
        </button>
      </p>
    </form>
  );
}

// =============================================================
// FIELD COMPONENT
// =============================================================

interface FieldProps {
  label: string;
  id: string;
  type?: string;
  autoComplete?: string;
  register: ReturnType<ReturnType<typeof useForm>["register"]>;
  error?: string;
}

function Field({ label, id, type = "text", autoComplete, register, error }: FieldProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-slate-200">{label}</Label>
      <Input
        id={id}
        type={type}
        autoComplete={autoComplete}
        {...register}
        className="bg-slate-950 border-slate-800 text-slate-100"
      />
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
