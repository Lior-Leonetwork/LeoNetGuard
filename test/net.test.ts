import { describe, expect, it } from "vitest";
import { assertSafeDestination, isBlockedAddress } from "../src/net.js";

describe("isBlockedAddress", () => {
  it("blocks link-local and cloud metadata addresses", () => {
    for (const a of ["169.254.169.254", "169.254.0.1", "fe80::1", "fd00:ec2::254", "100.100.100.200", "168.63.129.16", "fd20:ce::254", "::ffff:169.254.169.254"]) {
      expect(isBlockedAddress(a), a).toBe(true);
    }
  });
  it("allows loopback, private and public addresses", () => {
    for (const a of ["127.0.0.1", "::1", "10.0.0.5", "192.168.1.10", "93.184.216.34"]) {
      expect(isBlockedAddress(a), a).toBe(false);
    }
  });
});

describe("assertSafeDestination", () => {
  it("rejects a literal metadata address without resolving", async () => {
    const resolve = async () => {
      throw new Error("should not resolve");
    };
    await expect(assertSafeDestination("http://169.254.169.254/latest/meta-data", resolve)).rejects.toThrow("blocked");
    await expect(assertSafeDestination("http://[fe80::1]:8080/mcp", resolve)).rejects.toThrow("blocked");
  });

  it("rejects a hostname that resolves to a blocked address", async () => {
    const resolve = async () => ["93.184.216.34", "169.254.169.254"];
    await expect(assertSafeDestination("https://sneaky.example/mcp", resolve)).rejects.toThrow("sneaky.example");
  });

  it("accepts ordinary and local destinations", async () => {
    await expect(assertSafeDestination("https://ok.example/mcp", async () => ["93.184.216.34"])).resolves.toBeUndefined();
    await expect(assertSafeDestination("http://localhost:3000/mcp", async () => ["127.0.0.1"])).resolves.toBeUndefined();
  });
});
