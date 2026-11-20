import React, { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/red-hat-display";
import "@fontsource-variable/red-hat-text";
import { LendscopeApp } from "../shared/LendscopeApp";
import type { Action, State } from "../shared/model";
import "./shell.css";
async function api(path: string, body?: unknown) {
  const response = await fetch(`/api/${path}`, {
    credentials: "same-origin",
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Request failed.");
  return data;
}
function App() {
  const [state, setState] = useState<State | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = async () => setState(await api("state"));
  useEffect(() => {
    refresh()
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);
  // A signed webhook can complete a request at any time; poll while one is pending.
  const pending = state?.applicants.some((a) => a.request?.status === "pending" && !a.transactions.length);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(() => refresh().catch(() => {}), 10000);
    return () => window.clearInterval(timer);
  }, [pending]);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const password = new FormData(e.currentTarget).get("password");
    try {
      await api("login", { password });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (loading)
    return (
      <main className="auth">
        <p>Opening applications…</p>
      </main>
    );
  if (!state)
    return (
      <main className="auth">
        <div>
          <span className="auth-wordmark">lendscope.</span>
          <h1>Affordability, from the bank statement up.</h1>
          <p>Sign in to your lending example.</p>
          <form onSubmit={login}>
            <label>
              Application password
              <input name="password" type="password" autoComplete="current-password" required autoFocus />
            </label>
            {error && <p role="alert">{error}</p>}
            <button>Sign in</button>
          </form>
          <small>
            Use the password created by <code>npm run setup</code>.<br />
            This is a single-user starter with fictional applicants.
          </small>
        </div>
      </main>
    );
  return (
    <LendscopeApp
      state={state}
      dispatch={async (action: Action) => {
        await api("actions", action);
        await refresh();
      }}
      requestStatement={async (id) => {
        await api(`applicants/${encodeURIComponent(id)}/request`, {});
        await refresh();
      }}
      completeRequest={async (id) => {
        await api(`applicants/${encodeURIComponent(id)}/import`, {});
        await refresh();
      }}
      completeLabel={() => (state.mode === "sandbox" ? "Import sandbox statement" : "Import sample statement")}
      signOut={async () => {
        await api("logout", {});
        setState(null);
      }}
    />
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
