import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useSEO } from "@/hooks/useSEO";
import { ConversationSidebar } from "@/components/chat/ConversationSidebar";
import { ChatPanel } from "@/components/chat/ChatPanel";

const Index = () => {
  useSEO({
    title: "EmbroideryAI — Wearable Art Design Atelier",
    description:
      "Design custom embroidery patterns for your garments with an AI creative director. Stitch-ready briefs, placement, thread codes, and visual previews.",
    canonical: window.location.origin + "/",
  });

  const { user, loading } = useAuth();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    setActiveId(null);
  }, [user?.id]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-canvas">
        <div className="text-muted-foreground">Loading…</div>
      </div>
    );
  }

  if (!user) return <Navigate to="/auth" replace />;

  return (
    <main className="h-screen flex bg-canvas">
      <ConversationSidebar
        activeId={activeId}
        onSelect={setActiveId}
        onNew={async () => setActiveId(null)}
        refreshKey={refreshKey}
        email={user.email ?? undefined}
      />
      <ChatPanel
        conversationId={activeId}
        userId={user.id}
        onConversationUpdated={() => {
          setRefreshKey((k) => k + 1);
          // If a brand-new conversation was just created, refresh sidebar will surface it
        }}
      />
    </main>
  );
};

export default Index;
