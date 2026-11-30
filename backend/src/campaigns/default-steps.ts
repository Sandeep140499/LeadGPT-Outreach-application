import type { CampaignStep } from "./types.js";

export const DEFAULT_STEPS: CampaignStep[] = [
  {
    "stepNumber": 1,
    "delayMinutes": 0,
    "subject": "{{firstName}}, quick idea for {{company}}",
    "body": "Hi {{firstName}},\n\nI noticed {{company}} and thought a short note might be useful.\n\nWe help teams book more qualified conversations with less manual follow-up.\n\nOpen to a 15-min chat this week?\n\nBest,\n[Your Name]"
  },
  {
    "stepNumber": 2,
    "delayMinutes": 5,
    "subject": "Re: {{firstName}}, quick idea for {{company}}",
    "body": "Hi {{firstName}},\n\nJust bumping this in case it got buried.\n\nHappy to share a short example relevant to {{company}} if useful.\n\nEither way, appreciate your time.\n\nBest,\n[Your Name]"
  },
  {
    "stepNumber": 3,
    "delayMinutes": 5,
    "subject": "Should I close the loop, {{firstName}}?",
    "body": "Hi {{firstName}},\n\nI'll close the loop here unless this is still relevant for {{company}}.\n\nIf timing is better later, just reply and I’ll follow up then.\n\nThanks,\n[Your Name]"
  }
];
