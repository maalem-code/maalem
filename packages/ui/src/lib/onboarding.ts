import { computed, ref } from "vue";
import { t } from "@/i18n";

/** What a newcomer has done so far: each step of the first-steps checklist is derived, nothing here is stored except the agent test and the choice to hide the wizard. */
export interface Progress {
  agentTested: boolean;
  workspace: boolean;
  repo: boolean;
  session: boolean;
}
export interface Step {
  id: "agent" | "workspace" | "repo" | "session";
  label: string;
  done: boolean;
}
export const stepsOf = (p: Progress): Step[] => [
  { id: "agent", label: t("onboardingSteps.agent"), done: p.agentTested },
  { id: "workspace", label: t("onboardingSteps.workspace"), done: p.workspace },
  { id: "repo", label: t("onboardingSteps.repo"), done: p.repo },
  { id: "session", label: t("onboardingSteps.session"), done: p.session },
];
/** The first thing left to do (null when everything is done). */
export const nextStep = (p: Progress): Step | null => stepsOf(p).find((s) => !s.done) ?? null;

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
/** Agents that passed a test on this daemon (remembered per browser). */
export const testedAgents = ref<string[]>(JSON.parse(read("maalem.onboarding.agents") ?? "[]") as string[]);
export function markTested(id: string) {
  if (!testedAgents.value.includes(id)) testedAgents.value = [...testedAgents.value, id];
  localStorage.setItem("maalem.onboarding.agents", JSON.stringify(testedAgents.value));
}
/** The wizard is shown to an admin who has no workspace yet, until they finish or skip it. */
export const wizardDismissed = ref(read("maalem.onboarding.done") === "1");
export function dismissWizard() {
  wizardDismissed.value = true;
  localStorage.setItem("maalem.onboarding.done", "1");
}
/** Kept open across the steps even once the workspace exists (which would otherwise end the "no workspace" condition). */
export const wizardOpen = ref(false);
export const hasTestedAgent = computed(() => testedAgents.value.length > 0);
