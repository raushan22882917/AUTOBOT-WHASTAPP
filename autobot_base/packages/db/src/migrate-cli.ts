import { migrate } from "./migrate.js";

const ownerUrl = process.env.DATABASE_URL_OWNER;
if (!ownerUrl) {
  console.error("DATABASE_URL_OWNER is required");
  process.exit(1);
}
const applied = await migrate({ ownerUrl, appRolePassword: process.env.APP_DB_PASSWORD });
console.log(applied.length ? `applied: ${applied.join(", ")}` : "up to date");
