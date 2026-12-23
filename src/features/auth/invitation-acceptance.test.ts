import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthWeakPasswordError } from "@supabase/supabase-js";

const { adminRpc, getUser, redirect, rpc, updateUser } = vi.hoisted(() => ({
  adminRpc: vi.fn(),
  getUser: vi.fn(),
  redirect: vi.fn(),
  rpc: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/db/admin", () => ({
  createSupabaseAdminClient: () => ({ rpc: adminRpc }),
}));
vi.mock("@/lib/db/server", () => ({
  createSupabaseServerClient: () => ({
    auth: { getUser, updateUser },
    rpc,
  }),
}));

import {
  acceptInvitationAction,
  getInvitationAcceptance,
} from "@/features/auth/invitation-acceptance";

const invitationId = "77777777-7777-4777-8777-777777777777";
const invitation = {
  expires_at: "2026-07-28T12:00:00.000Z",
  invitation_id: invitationId,
  invitation_status: "pending",
  invited_role: "super_admin",
  organization_name: "Harbor Property Group",
  password_required: true,
  scope_name: "All branches",
  staff_name: null,
};

describe("invitation acceptance", () => {
  beforeEach(() => {
    adminRpc.mockReset();
    getUser.mockReset();
    redirect.mockReset();
    rpc.mockReset();
    updateUser.mockReset();
    adminRpc.mockResolvedValue({ error: null });
    getUser.mockResolvedValue({
      data: { user: { email: "owner@example.com", id: "user-1" } },
      error: null,
    });
  });

  it("asks a signed-out recipient to open the email link or sign in", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });

    await expect(getInvitationAcceptance(invitationId)).resolves.toEqual({
      state: "signed_out",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not reveal invitation details to the wrong signed-in account", async () => {
    rpc.mockResolvedValue({ data: [], error: null });

    await expect(getInvitationAcceptance(invitationId)).resolves.toEqual({
      accountEmail: "owner@example.com",
      state: "unavailable",
    });
  });

  it("explains an expired invitation to the matching signed-in account without attempting acceptance", async () => {
    rpc.mockResolvedValue({
      data: [{ ...invitation, invitation_status: "expired" }],
      error: null,
    });
    const formData = new FormData();
    formData.set("invitationId", invitationId);

    await expect(acceptInvitationAction({}, formData)).resolves.toEqual({
      message: "This invitation has expired. An admin can renew it in Settings, then Access.",
      status: "error",
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "get_organization_invitation_for_acceptance",
      { p_invitation_id: invitationId },
    );
    expect(updateUser).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it.each(["super_admin", "operations_manager", "operations_member"])(
    "uses the same password requirement for %s invitations",
    async (role) => {
    rpc.mockResolvedValue({
      data: [{ ...invitation, invited_role: role }],
      error: null,
    });

    await expect(getInvitationAcceptance(invitationId)).resolves.toEqual({
      accountEmail: "owner@example.com",
      expiresAt: invitation.expires_at,
      invitationId,
      organizationName: "Harbor Property Group",
      passwordRequired: true,
      role,
      scopeName: "All branches",
      staffName: null,
      state: "pending",
    });
    expect(rpc).toHaveBeenCalledWith(
      "get_organization_invitation_for_acceptance",
      { p_invitation_id: invitationId },
    );
    },
  );

  it("maps a false password requirement from the invitation acceptance boundary", async () => {
    rpc.mockResolvedValue({
      data: [{ ...invitation, password_required: false }],
      error: null,
    });

    await expect(getInvitationAcceptance(invitationId)).resolves.toMatchObject({
      passwordRequired: false,
      state: "pending",
    });
    expect(rpc).toHaveBeenCalledWith(
      "get_organization_invitation_for_acceptance",
      { p_invitation_id: invitationId },
    );
  });

  it.each(["Abcdefg1", "CorrectHorse9Battery"])("sets an accepted new password before invitation acceptance: %s", async (password) => {
    rpc
      .mockResolvedValueOnce({ data: [invitation], error: null })
      .mockResolvedValueOnce({ data: "member-1", error: null });
    updateUser.mockResolvedValue({ error: null });
    redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
    const formData = new FormData();
    formData.set("invitationId", invitationId);
    formData.set("password", password);
    formData.set("passwordConfirm", password);

    await expect(acceptInvitationAction({}, formData)).rejects.toThrow(
      "redirect:/workspace",
    );
    expect(updateUser).toHaveBeenCalledWith({ password });
    expect(adminRpc).toHaveBeenCalledWith(
      "record_auth_password_credential_proof",
      {
        p_auth_user_id: "user-1",
        p_proof_method: "invitation_password",
      },
    );
    expect(rpc).toHaveBeenLastCalledWith("accept_organization_invitation", {
      p_invitation_id: invitationId,
    });
    expect(updateUser.mock.invocationCallOrder[0]).toBeLessThan(
      adminRpc.mock.invocationCallOrder[0],
    );
    expect(adminRpc.mock.invocationCallOrder[0]).toBeLessThan(
      rpc.mock.invocationCallOrder[1],
    );
  });

  it("rejects seven-character invitation passwords before changing credentials or membership", async () => {
    const tooShortPassword = "A" + "b".repeat(5) + "1";
    expect(tooShortPassword).toHaveLength(7);
    rpc.mockResolvedValueOnce({ data: [invitation], error: null });
    const formData = new FormData();
    formData.set("invitationId", invitationId);
    formData.set("password", tooShortPassword);
    formData.set("passwordConfirm", tooShortPassword);

    await expect(acceptInvitationAction({}, formData)).resolves.toMatchObject({
      status: "error",
      fieldErrors: {
        password: ["Use at least 8 characters with lowercase, uppercase, and a number. Symbols are optional."],
      },
    });
    expect(updateUser).not.toHaveBeenCalled();
    expect(adminRpc).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("keeps membership pending when a new identity cannot set its password", async () => {
    getUser.mockResolvedValue({
      data: { user: { email: "invitee@example.com" } },
      error: null,
    });
    rpc.mockResolvedValueOnce({
      data: [{ ...invitation, password_required: true }],
      error: null,
    });
    updateUser.mockResolvedValue({ error: new Error("password rejected") });
    const formData = new FormData();
    formData.set("invitationId", invitationId);
    formData.set("password", "CorrectHorse9Battery");
    formData.set("passwordConfirm", "CorrectHorse9Battery");

    const result = await acceptInvitationAction({}, formData);

    expect(result).toEqual({
      message: "The password could not be created. Try again or request a new invitation.",
      status: "error",
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it("does not accept when password proof cannot be established", async () => {
    rpc
      .mockResolvedValueOnce({ data: [invitation], error: null })
      .mockResolvedValueOnce({ data: "member-1", error: null });
    updateUser.mockResolvedValue({ error: null });
    adminRpc.mockResolvedValue({ error: new Error("proof unavailable") });
    const formData = new FormData();
    formData.set("invitationId", invitationId);
    formData.set("password", "CorrectHorse9Battery");
    formData.set("passwordConfirm", "CorrectHorse9Battery");

    const result = await acceptInvitationAction({}, formData);

    expect(result).toEqual({
      message: "The password could not be confirmed. Request a fresh invitation or use password recovery.",
      status: "error",
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      label: "character rejection",
      error: new AuthWeakPasswordError("CorrectHorse9Battery private@example.invalid provider-token-canary", 422, ["characters"]),
      message: "Use at least 8 characters with lowercase, uppercase, and a number. Symbols are optional.",
    },
    {
      label: "leaked password rejection",
      error: new AuthWeakPasswordError("CorrectHorse9Battery private@example.invalid provider-token-canary", 422, ["pwned"]),
      message: "This password has appeared in a data breach. Choose a different password that you have not used elsewhere.",
    },
    {
      label: "unknown provider failure",
      error: Object.assign(new Error("weak_password pwned CorrectHorse9Battery private@example.invalid provider-token-canary"), { code: "unexpected_failure" }),
      message: "The password could not be created. Try again or request a new invitation.",
    },
  ])("returns safe instructions and keeps membership pending after $label", async ({ error, message }) => {
    rpc.mockResolvedValueOnce({ data: [invitation], error: null });
    updateUser.mockResolvedValue({ error });
    const formData = new FormData();
    formData.set("invitationId", invitationId);
    formData.set("password", "CorrectHorse9Battery");
    formData.set("passwordConfirm", "CorrectHorse9Battery");

    const result = await acceptInvitationAction({}, formData);

    expect(result).toEqual({ message, status: "error" });
    for (const privateDetail of ["CorrectHorse9Battery", "private@example.invalid", "provider-token-canary"]) {
      expect(JSON.stringify(result)).not.toContain(privateDetail);
    }
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(adminRpc).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("accepts an existing identity without changing its password", async () => {
    rpc
      .mockResolvedValueOnce({
        data: [{ ...invitation, password_required: false }],
        error: null,
      })
      .mockResolvedValueOnce({ data: "member-1", error: null });
    redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
    const formData = new FormData();
    formData.set("invitationId", invitationId);

    await expect(acceptInvitationAction({}, formData)).rejects.toThrow(
      "redirect:/workspace",
    );
    expect(updateUser).not.toHaveBeenCalled();
    expect(adminRpc).not.toHaveBeenCalled();
  });
});
