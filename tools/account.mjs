// The throwaway account the tools play with. It is made up on first use, kept out of git, and only for your own machine.
import { randomBytes } from "node:crypto"; import { existsSync, readFileSync, writeFileSync } from "node:fs";
const file = new URL("./dev-account.json", import.meta.url);
/** Signs in at `base`, introducing the account to a server that has never met it. Returns the token. */
export async function signIn(base) {
  if (!existsSync(file)) writeFileSync(file, JSON.stringify({ note: "Throwaway account for trying the game on localhost. Never use it on a public server.", name: `Dev_${randomBytes(3).toString("hex")}`, password: randomBytes(18).toString("base64url") }, null, 2));
  const { name, password } = JSON.parse(readFileSync(file, "utf8"));
  const ask = async (path) => (await fetch(`${base}/api/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, password }) })).json();
  let { token, error } = await ask("login"); if (!token) ({ token, error } = await ask("register"));
  if (!token) throw new Error(error); return token;
}
