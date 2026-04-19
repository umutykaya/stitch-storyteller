import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Needle } from "@/components/Logo";
import { cn } from "@/lib/utils";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  image_url?: string | null;
  caption?: string | null;
  pending?: boolean;
}

export function MessageBubble({ msg }: { msg: ChatMessage }) {
  const isUser = msg.role === "user";

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-tr-sm bg-primary text-primary-foreground px-4 py-3 shadow-soft">
          <p className="whitespace-pre-wrap leading-relaxed text-sm">{msg.content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex gap-3">
      <div className="h-8 w-8 shrink-0 rounded-full bg-gradient-ink flex items-center justify-center shadow-soft">
        <Needle className="h-4 w-4 text-primary-glow" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-display text-muted-foreground mb-1">EmbroideryAI</div>
        <div className="rounded-2xl rounded-tl-sm bg-card border border-border px-4 py-3 shadow-soft">
          {msg.image_url ? (
            <figure className="mb-3">
              <img
                src={msg.image_url}
                alt={msg.caption ?? "Embroidery design preview"}
                className="rounded-lg w-full max-w-md border border-border shadow-soft"
                loading="lazy"
              />
              {msg.caption && (
                <figcaption className="text-xs text-muted-foreground mt-2 italic font-display">
                  {msg.caption}
                </figcaption>
              )}
            </figure>
          ) : null}
          {msg.content ? (
            <div className="prose-thread text-sm">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
            </div>
          ) : msg.pending && !msg.image_url ? (
            <ThinkingDots />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ThinkingDots() {
  return (
    <div className="flex items-center gap-1 py-1">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={cn("h-1.5 w-3 bg-primary rounded-full animate-thread origin-bottom")}
          style={{ animationDelay: `${i * 0.18}s` }}
        />
      ))}
    </div>
  );
}
