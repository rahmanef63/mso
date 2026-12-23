import { audit } from "@/lib/host/audit";
import { authorizeHttpAction, deleteHttpAction, revokeHttpAction, saveHttpAction } from "@/lib/workflow/http-action-store";
import { deleteWorkflowVariable, setWorkflowVariable } from "@/lib/workflow/variables";

type Body = Record<string, unknown>;

/** Private settings that decide where a secret may go. The route requires a live Owner first. */
const SETTINGS: Record<string, (principal: string, body: Body) => Promise<unknown>> = {
  variable_set: (principal, body) => setWorkflowVariable(principal, String(body.key ?? ""), body.value, body.secret === true),
  variable_delete: (principal, body) => deleteWorkflowVariable(principal, String(body.key ?? "")),
  http_action_save: (principal, body) => saveHttpAction(principal, body.definition),
  http_action_authorize: (principal, body) => authorizeHttpAction(principal, String(body.id ?? ""), String(body.expected_revision ?? "")),
  http_action_revoke: (principal, body) => revokeHttpAction(principal, String(body.id ?? "")),
  http_action_delete: (principal, body) => deleteHttpAction(principal, String(body.id ?? "")),
};

export const isOwnerSetting = (action: string): boolean => Object.hasOwn(SETTINGS, action);

export async function changeOwnerSetting(principal: string, action: string, body: Body): Promise<unknown> {
  const result = await SETTINGS[action]!(principal, body);
  if (action.startsWith("http_action_")) {
    const row = result as { id: string; origin?: string; revision?: string };
    await audit({
      action: "workflow.http_action.binding", actor: principal, target: row.id, detail: action.slice("http_action_".length),
      meta: { ...(row.origin ? { origin: row.origin } : {}), ...(row.revision ? { revision: row.revision.slice(0, 12) } : {}) },
    });
  }
  return result;
}
