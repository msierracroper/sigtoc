import React, { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { signIn, signUp } from "../../services/auth";
import Button from "../ui/Button";

// Mensajes de Supabase Auth traducidos (llegan en inglés)
function friendlyError(err) {
  const msg = (err?.message || "").toLowerCase();
  if (msg.includes("invalid login")) return "Correo o contraseña incorrectos.";
  if (msg.includes("banned")) return "Tu acceso está desactivado. Habla con un administrador.";
  if (msg.includes("email not confirmed")) return "Confirma tu correo antes de iniciar sesión.";
  if (msg.includes("already registered")) return "Ya existe una cuenta con este correo. Inicia sesión.";
  if (msg.includes("password should be")) return "La contraseña debe tener al menos 6 caracteres.";
  if (msg.includes("valid email") || msg.includes("invalid email")) return "Escribe un correo válido.";
  if (msg.includes("fetch") || msg.includes("network")) return "Sin conexión con el servidor. Revisa tu internet e inténtalo de nuevo.";
  return "No pudimos iniciar sesión. Inténtalo de nuevo.";
}

// En producción los usuarios los crea el administrador (Supabase → Authentication → Add user)
// y el registro público queda apagado. Solo se muestra "Crear cuenta" con VITE_ALLOW_SIGNUP=true.
const ALLOW_SIGNUP = import.meta.env.VITE_ALLOW_SIGNUP === "true";

// Marca del cliente en el inicio de sesión (opcional, por instalación):
//   VITE_CLIENT_LOGO=/brand/cliente-logo.webp   VITE_CLIENT_NAME=C&C Sonido
// Sin estas variables (p. ej. la demo) se ve solo la marca SIGTOC.
const CLIENT_LOGO = import.meta.env.VITE_CLIENT_LOGO || "";
const CLIENT_NAME = import.meta.env.VITE_CLIENT_NAME || "";

/* ============ LOGIN / SIGNUP (Supabase Auth) ============ */
export default function LoginScreen({ onAuthed }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(""); setInfo(""); setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error: err } = await signUp(email, password);
        if (err) throw err;
        if (data.session) onAuthed(data.session);
        else setInfo("Cuenta creada. Si tu proyecto exige confirmación, revisa tu correo antes de iniciar sesión.");
      } else {
        const { data, error: err } = await signIn(email, password);
        if (err) throw err;
        onAuthed(data.session);
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-[380px]">
        {CLIENT_LOGO ? (
          <div className="flex flex-col items-center text-center mb-6">
            <img src={CLIENT_LOGO} alt={CLIENT_NAME || "Logo de la empresa"} width="640" height="416"
              className="w-[220px] sm:w-[248px] h-auto drop-shadow-[0_6px_14px_rgba(0,0,0,.18)]" />
            <p className="mt-4 text-[13px] text-ink2 leading-tight">
              <b className="font-bold text-ink tracking-tight">SIGTOC</b> · Trazabilidad y auditoría de pedidos
            </p>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 mb-6">
            <span className="w-9 h-9 rounded-[10px] bg-topbar text-white grid place-items-center text-[16px] font-extrabold">S</span>
            <div>
              <p className="text-[16px] font-bold tracking-tight leading-tight">SIGTOC</p>
              <p className="text-[12.5px] text-ink2 leading-tight">Trazabilidad y auditoría de pedidos</p>
            </div>
          </div>
        )}
        <form onSubmit={submit} className="card p-6 space-y-4" noValidate>
          <h1 className="text-[18px] font-bold tracking-tight">{mode === "login" ? "Inicia sesión" : "Crea tu cuenta"}</h1>
          <div>
            <label className="label" htmlFor="email">Correo</label>
            <input id="email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email"
              className="field" placeholder="tucorreo@empresa.com" />
          </div>
          <div>
            <label className="label" htmlFor="password">Contraseña</label>
            <div className="relative">
              <input id="password" value={password} onChange={(e) => setPassword(e.target.value)} type={showPassword ? "text" : "password"}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                className="field pr-11" placeholder="Mínimo 6 caracteres" />
              <button type="button" onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"} title={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                className="absolute right-0 top-0 h-full w-11 grid place-items-center text-ink2 hover:text-ink">
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>
          {error && <p className="text-[13px] font-medium text-crit" role="alert">{error}</p>}
          {info && <p className="text-[13px] font-medium text-ok" role="status">{info}</p>}
          <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>
            {mode === "login" ? "Ingresar" : "Crear cuenta"}
          </Button>
        </form>
        {ALLOW_SIGNUP ? (
        <div className="flex items-center justify-center gap-2 mt-4 text-[13px] text-ink2">
          {mode === "login" ? "¿Primera vez?" : "¿Ya tienes cuenta?"}
          <Button size="sm" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); setInfo(""); }}>
            {mode === "login" ? "Crear cuenta" : "Iniciar sesión"}
          </Button>
        </div>
        ) : (
          <p className="text-center mt-4 text-[13px] text-ink2">¿No tienes acceso? Pídeselo al administrador.</p>
        )}
      </div>
    </div>
  );
}
