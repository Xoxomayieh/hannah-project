import { create } from "zustand";
import type { TripPlan } from "./api";

/** State shared by the form, the results, the log sheets and Rig. */
interface AppState {
  /** The trip on screen. The form, a shared link and Rig all set it. */
  plan: TripPlan | null;
  showPlan: (plan: TripPlan) => void;

  logsOpen: boolean;
  logDay: number; // 0-based
  openLogs: (day?: number) => void;
  setLogDay: (day: number) => void;
  closeLogs: () => void;

  /** Bumped to ask the open log dialog for a PDF download. */
  pdfRequest: number;
  downloadLogs: () => void;

  rigOpen: boolean;
  setRigOpen: (open: boolean) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  plan: null,
  showPlan: (plan) => {
    // Rig may hand back the trip already on screen; don't replay the reveal.
    if (plan.trip_id && plan.trip_id === get().plan?.trip_id) return;
    set({ plan, logDay: 0 });
  },

  logsOpen: false,
  logDay: 0,
  openLogs: (day) => set((s) => ({ logsOpen: true, logDay: day ?? s.logDay })),
  setLogDay: (logDay) => set({ logDay }),
  closeLogs: () => set({ logsOpen: false, pdfRequest: 0 }),

  pdfRequest: 0,
  downloadLogs: () => set((s) => ({ logsOpen: true, pdfRequest: s.pdfRequest + 1 })),

  rigOpen: false,
  setRigOpen: (rigOpen) => set({ rigOpen }),
}));
