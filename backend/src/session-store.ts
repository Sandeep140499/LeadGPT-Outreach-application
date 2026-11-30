import mongoose from "mongoose";
import type { SessionStore } from "./auth.js";

const sessionSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const AuthSession = mongoose.model("AuthSession", sessionSchema);

export const mongoSessions: SessionStore = {
  async create(session) {
    await AuthSession.create({ _id: session.id, expiresAt: session.expiresAt });
  },
  async isActive(id, now) {
    return (await AuthSession.exists({ _id: id, expiresAt: { $gt: now } })) !== null;
  },
  async remove(id) {
    await AuthSession.deleteOne({ _id: id });
  },
};
