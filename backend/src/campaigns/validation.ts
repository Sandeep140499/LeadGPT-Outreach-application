import { z } from "zod";
import { templateErrors } from "./templates.js";

export const campaignIdentifier = z.string().regex(/^[a-f0-9]{24}$/i);
export const stepSchema = z.object({
  stepNumber: z.number().int().min(1).max(5),
  delayMinutes: z.number().int().min(0).max(43200),
  subject: z.string().trim().min(1).max(255).refine(value => !/[\r\n]/.test(value), "Subject cannot contain line breaks"),
  body: z.string().trim().min(1).max(20000),
});

export const campaignInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  mailboxId: campaignIdentifier,
  steps: z.array(stepSchema).min(2).max(5),
}).superRefine((value, context) => {
  value.steps.forEach((step, index) => {
    if (step.stepNumber !== index + 1) {
      context.addIssue({ code: "custom", path: ["steps", index, "stepNumber"], message: "Steps must be ordered from 1" });
    }
    if (index === 0 && step.delayMinutes !== 0) {
      context.addIssue({ code: "custom", path: ["steps", index, "delayMinutes"], message: "The first step must have zero delay" });
    }
    for (const field of ["subject", "body"] as const) {
      for (const message of templateErrors(step[field])) {
        context.addIssue({ code: "custom", path: ["steps", index, field], message });
      }
    }
  });
});
