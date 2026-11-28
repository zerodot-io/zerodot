// SPDX-License-Identifier: AGPL-3.0-only

import type { MissingCredential } from "@zerodot/nodes";

/**
 * The link to the credentials page that opens the add dialog for one credential type. With
 * `workflowId` and `nodeId`, the saved credential is set on that node of the draft.
 */
export function credentialLinkFor(
  baseUrl: string,
  projectSlug: string,
  target: { type: string; workflowId?: string; nodeId?: string },
): string {
  const params = new URLSearchParams({ new: target.type });
  if (target.workflowId && target.nodeId) {
    params.set("workflow", target.workflowId);
    params.set("node", target.nodeId);
  }
  return `${baseUrl.replace(/\/+$/, "")}/p/${encodeURIComponent(projectSlug)}/credentials?${params}`;
}

export type CredentialWarning = {
  code: "credential_missing";
  nodeId: string;
  nodeName: string;
  nodeType: string;
  credentialType: string;
  url: string;
  message: string;
};

/** Tells an API client what to do for one node that has no credential. Never has a secret. */
export function credentialWarning(
  missing: MissingCredential,
  baseUrl: string,
  projectSlug: string,
  workflowId: string,
): CredentialWarning {
  const url = credentialLinkFor(baseUrl, projectSlug, {
    type: missing.credentialType,
    workflowId,
    nodeId: missing.nodeId,
  });
  return {
    code: "credential_missing",
    nodeId: missing.nodeId,
    nodeName: missing.nodeName,
    nodeType: missing.nodeType,
    credentialType: missing.credentialType,
    url,
    message: `The node "${missing.nodeName}" (${missing.nodeType}) needs a credential of type ${missing.credentialType}. Ask the user to add it here: ${url}. After that, call list_credentials and set credentialId, or the link sets it for you.`,
  };
}
