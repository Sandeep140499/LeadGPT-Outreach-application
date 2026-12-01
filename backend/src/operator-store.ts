import mongoose from "mongoose";

export interface OperatorCredentials { email: string; passwordHash: string; }
export interface OperatorStore {
  find(): Promise<OperatorCredentials | null>;
  createFirst(operator: OperatorCredentials): Promise<boolean>;
}
const schema = new mongoose.Schema({
  _id: { type: String, required: true, enum: ["operator"] },
  email: { type: String, required: true },
  passwordHash: { type: String, required: true, select: false },
}, { timestamps: true, versionKey: false });
export const Operator = mongoose.model("Operator", schema);
export const mongoOperators: OperatorStore = {
  async find() {
    const value = await Operator.findById("operator").select("+passwordHash");
    return value ? { email: value.email, passwordHash: value.passwordHash } : null;
  },
  async createFirst(operator) {
    try { await Operator.create({ _id: "operator", ...operator }); return true; }
    catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === 11000) return false;
      throw error;
    }
  },
};
