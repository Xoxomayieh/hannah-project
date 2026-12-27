import { lazy, Suspense, useState } from "react";
import { LoadingScreen } from "@/components/LoadingScreen";
import { ViewportStage } from "@/features/stage/ViewportStage";
import { useAppStore } from "@/lib/store";

const ChatDock = lazy(() => import("@/features/rig/ChatDock"));
const LogSheetsDialog = lazy(() => import("@/features/logs/LogSheetsDialog"));

export default function App() {
  const [booted, setBooted] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const plan = useAppStore((s) => s.plan);

  return (
    <>
      {!booted && (
        <LoadingScreen progress={loadProgress} isReady={isReady} onComplete={() => setBooted(true)} />
      )}
      <ViewportStage onProgress={setLoadProgress} onReady={() => setIsReady(true)} booted={booted} />
      <Suspense>
        {booted && <ChatDock />}
        {plan && <LogSheetsDialog plan={plan} />}
      </Suspense>
    </>
  );
}
