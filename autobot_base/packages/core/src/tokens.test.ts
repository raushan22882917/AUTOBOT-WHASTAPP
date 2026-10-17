import { describe, expect, it } from "vitest";
import { generateApiKey, parseApiKey } from "./tokens.js";
import { can, canAssignRole } from "./permissions.js";

describe("api keys", () => {
  it("round-trips prefix and hash", () => {
    const k = generateApiKey();
    const p = parseApiKey(k.key);
    expect(p).toEqual({ prefix: k.prefix, hash: k.hash });
  });
  it("rejects malformed keys", () => {
    expect(parseApiKey("nope")).toBeNull();
    expect(parseApiKey("ab_live_short_x")).toBeNull();
  });
});

describe("permissions", () => {
  it("viewer cannot write agents", () => expect(can("viewer", "agents:write")).toBe(false));
  it("agent_editor can write agents but not manage members", () => {
    expect(can("agent_editor", "agents:write")).toBe(true);
    expect(can("agent_editor", "members:manage")).toBe(false);
  });
  it("only owner can assign owner", () => {
    expect(canAssignRole("admin", "owner")).toBe(false);
    expect(canAssignRole("owner", "owner")).toBe(true);
    expect(canAssignRole("admin", "viewer")).toBe(true);
    expect(canAssignRole("support_agent", "viewer")).toBe(false);
  });
});
