export const REPOSITORY = "NicoCipher/DepotFlow";
export const REF = "refs/heads/cipher/depotflow-sentry-hosted-once-dec25";
export const WORKFLOW_REF = REPOSITORY + "/.github/workflows/verify-app.yml@" + REF;
const SHA = /^[a-f0-9]{40}$/;
const ID = /^[1-9]\d{0,24}$/;

export function preflightAuthority(env, actualHead) {
  if (
    env.GITHUB_REPOSITORY !== REPOSITORY ||
    env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    env.GITHUB_REF !== REF ||
    env.GITHUB_WORKFLOW_REF !== WORKFLOW_REF ||
    env.GITHUB_RUN_ATTEMPT !== "1" ||
    !ID.test(env.GITHUB_RUN_ID ?? "") ||
    !SHA.test(env.GITHUB_SHA ?? "") ||
    env.GITHUB_WORKFLOW_SHA !== env.GITHUB_SHA ||
    actualHead !== env.GITHUB_SHA
  ) throw new Error("Synthetic workflow authority refused");
  return { run: env.GITHUB_RUN_ID, sha: env.GITHUB_SHA };
}

export function approvedAuthority(env, actualHead) {
  const local = preflightAuthority(env, actualHead);
  if (
    !ID.test(env.DF_APPROVED_RUN_ID ?? "") ||
    !SHA.test(env.DF_APPROVED_SHA ?? "") ||
    !ID.test(env.DF_APPROVED_PROJECT_ID ?? "") ||
    env.DF_APPROVED_RUN_ID !== local.run ||
    env.DF_APPROVED_SHA !== local.sha
  ) throw new Error("Independently approved synthetic run not proved");
  return { ...local, project: env.DF_APPROVED_PROJECT_ID };
}
