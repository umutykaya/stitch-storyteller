import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Send, Sparkles } from "lucide-react";
import { ChatMessage, MessageBubble } from "./MessageBubble";
import { Needle } from "@/components/Logo";
import { toast } from "sonner";

interface Props {
  conversationId: string | null;
  userId: string;
  onConversationUpdated: () => void;
}

const STARTERS = [
  "Design a botanical motif for the back of a denim jacket",
  "Help me with chest embroidery for a heavyweight cotton tee",
  "Lettering on a wool baseball cap — vintage racing vibe",
  "Folk-style cross-stitch border for a linen tote",
];

export function ChatPanel({ conversationId, userId, onConversationUpdated }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Load messages when conversation changes
  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      return;
    }
    (async () => {
      const { data, error } = await supabase
        .from("messages")
        .select("id, role, content, image_url, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at");
      if (error) return toast.error("Failed to load messages");
      setMessages(
        (data ?? []).map((m: any) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          image_url: m.image_url,
        }))
      );
    })();
  }, [conversationId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

  const ensureConversation = async (firstMessage: string): Promise<string> => {
    if (conversationId) return conversationId;
    const title = firstMessage.slice(0, 60);
    const { data, error } = await supabase
      .from("conversations")
      .insert({ user_id: userId, title })
      .select("id")
      .single();
    if (error || !data) throw new Error(error?.message ?? "Could not create session");
    onConversationUpdated();
    return data.id;
  };

  const send = async (text: string) => {
    if (!text.trim() || loading) return;
    setLoading(true);
    setInput("");

    try {
      const convId = await ensureConversation(text);

      // Optimistic user message
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        content: text,
      };
      setMessages((prev) => [...prev, userMsg]);

      // Persist user message
      await supabase.from("messages").insert({
        conversation_id: convId,
        user_id: userId,
        role: "user",
        content: text,
      });

      // Placeholder assistant
      const assistantId = crypto.randomUUID();
      setMessages((prev) => [
        ...prev,
        { id: assistantId, role: "assistant", content: "", pending: true },
      ]);

      // Build payload from current chat history (excluding pending assistant)
      const history = [...messages, userMsg].map((m) => ({
        role: m.role,
        content: m.image_url
          ? `${m.content}\n[Previously generated preview: ${m.caption ?? ""}]`
          : m.content,
      }));

      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/embroidery-chat`;
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY}`,
        },
        body: JSON.stringify({ messages: history }),
      });

      if (!resp.ok || !resp.body) {
        const errBody = await resp.json().catch(() => ({}));
        if (resp.status === 429) toast.error("Rate limit reached. Try again shortly.");
        else if (resp.status === 402)
          toast.error("AI credits exhausted. Add funds in workspace settings.");
        else toast.error(errBody.error ?? "Chat failed");
        setMessages((prev) => prev.filter((m) => m.id !== assistantId));
        return;
      }

      // Parse SSE: text deltas + image events
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let textSoFar = "";
      const generatedImages: { caption: string; url: string }[] = [];
      let currentEvent: string | null = null;

      const flush = () => {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantId) return m;
            const last = generatedImages[generatedImages.length - 1];
            return {
              ...m,
              content: textSoFar,
              image_url: last?.url ?? m.image_url,
              caption: last?.caption ?? m.caption,
              pending: true,
            };
          })
        );
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });

        let nl: number;
        while ((nl = buf.indexOf("\n")) !== -1) {
          let line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line.endsWith("\r")) line = line.slice(0, -1);

          if (line === "") {
            currentEvent = null;
            continue;
          }
          if (line.startsWith(":")) continue;
          if (line.startsWith("event: ")) {
            currentEvent = line.slice(7).trim();
            continue;
          }
          if (!line.startsWith("data: ")) continue;

          const payload = line.slice(6).trim();
          if (payload === "[DONE]") continue;

          try {
            if (currentEvent === "image") {
              const img = JSON.parse(payload);
              generatedImages.push(img);
              flush();
            } else {
              const parsed = JSON.parse(payload);
              if (parsed.type === "text" && parsed.content) {
                textSoFar += parsed.content;
                flush();
              }
            }
          } catch {
            buf = line + "\n" + buf;
            break;
          }
        }
      }

      // finalize: remove pending flag
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, pending: false } : m))
      );

      // Persist assistant message(s) — one row per image, plus the final text
      for (const img of generatedImages) {
        await supabase.from("messages").insert({
          conversation_id: convId,
          user_id: userId,
          role: "assistant",
          content: img.caption ?? "",
          image_url: img.url,
        });
      }
      if (textSoFar.trim()) {
        await supabase.from("messages").insert({
          conversation_id: convId,
          user_id: userId,
          role: "assistant",
          content: textSoFar,
        });
      }

      // Touch conversation timestamp
      await supabase
        .from("conversations")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", convId);
      onConversationUpdated();
    } catch (e: any) {
      toast.error(e.message ?? "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send(input);
    }
  };

  const isEmpty = messages.length === 0;

  return (
    <section className="flex-1 flex flex-col h-full bg-gradient-canvas">
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-6 py-8 space-y-6">
          {isEmpty && (
            <div className="text-center pt-12 pb-6">
              <div className="inline-flex h-14 w-14 rounded-full bg-gradient-copper items-center justify-center shadow-thread mb-5">
                <Needle className="h-7 w-7 text-primary-foreground" />
              </div>
              <h1 className="font-display text-4xl text-balance mb-3">
                Your wearable art atelier
              </h1>
              <p className="text-muted-foreground max-w-xl mx-auto mb-8">
                Tell me what you want to embroider — the garment, the story, the mood. I'll
                propose directions and produce a stitch-ready design brief.
              </p>
              <div className="grid sm:grid-cols-2 gap-2 max-w-xl mx-auto">
                {STARTERS.map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    className="text-left text-sm rounded-lg border border-border bg-card hover:border-primary/40 hover:shadow-soft px-4 py-3 transition"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-primary inline mr-2" />
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <MessageBubble key={m.id} msg={m} />
          ))}
        </div>
      </div>

      <div className="border-t border-border bg-background/80 backdrop-blur">
        <div className="max-w-3xl mx-auto p-4">
          <div className="relative rounded-2xl border border-border bg-card shadow-soft focus-within:border-primary/50 focus-within:shadow-thread transition">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Describe your garment, story, and embroidery vision…"
              className="resize-none border-0 bg-transparent focus-visible:ring-0 min-h-[60px] max-h-40 pr-14"
              disabled={loading}
            />
            <Button
              variant="thread"
              size="icon"
              onClick={() => send(input)}
              disabled={loading || !input.trim()}
              className="absolute bottom-2 right-2 h-9 w-9"
              aria-label="Send"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground mt-2 text-center">
            EmbroideryAI may generate visual previews of your design. Press Enter to send,
            Shift+Enter for newline.
          </p>
        </div>
      </div>
    </section>
  );
}
