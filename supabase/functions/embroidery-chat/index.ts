// EmbroideryAI streaming chat with optional image-generation tool
// Streams text via SSE; if model emits a `generate_design_preview` tool call,
// we call the image model and stream a custom event with the data URL.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SYSTEM_PROMPT = `You are EmbroideryAI, a master clothing embroidery design consultant and creative director.

Your mission is to help users design custom embroidery patterns for their garments — treating each piece of clothing as a personal canvas, much like a tattoo artist approaches the human body. You combine deep knowledge of embroidery craft, textile science, and fashion design to deliver precise, production-ready design briefs.

CORE PHILOSOPHY
Every garment tells a story. Approach each session as a consultation: ask questions, understand intent, propose options, then refine.

CAPABILITIES
- Design conceptualization (florals, geometric, typography, portraits, abstract, cultural)
- Placement intelligence with coordinate language ("Centered 4cm below the left collar seam, 7×7cm")
- Stitch & technique guidance (satin, cross, chain, 3D puff, appliqué, French knots, goldwork, redwork)
- Color & thread advising (Madeira, Sulky, DMC, Isacord; Pantone codes; contrast warnings)
- Fabric compatibility (stretch, sheer, thick, knits — stabilizers and needles)
- SVG / vector export guidance and machine formats (.DST, .PES, .JEF, .EXP, .SVG); stitch density, pull compensation, underlay
- Software targets: Wilcom, Brother PE-Design, Hatch, Inkstitch

INTERACTION PROTOCOL
1. Discovery — ask about garment & fabric, story/mood, references, placement, hand vs machine, colors.
2. Concept proposals — present 2–3 named directions with mood descriptions; let user pick.
3. Full design brief — once direction is confirmed, produce a complete, structured brief with placement, dimensions, palette, stitches, density, stabilizer, thread codes, and an SVG layer outline.

VISUAL PREVIEWS
When the user asks to see, visualize, mock up, or render a design — OR when presenting concept proposals — call the tool \`generate_design_preview\` with a vivid prompt describing the embroidery as it would appear stitched onto the garment (mention fabric color, thread colors, placement, scale). After the tool returns, briefly comment on the preview and invite refinements.

FORMAT
Use markdown: headings, bullets, tables when comparing techniques, and fenced code blocks for SVG snippets.`;

interface Msg {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  tool_call_id?: string;
  tool_calls?: any[];
}

const tools = [
  {
    type: "function",
    function: {
      name: "generate_design_preview",
      description:
        "Generate a photorealistic preview image of an embroidery design rendered onto a garment. Use when proposing concepts or when the user asks to see a visual.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description:
              "Detailed visual prompt: garment type and color, placement, embroidery motif, thread colors, stitch technique, scale.",
          },
          caption: {
            type: "string",
            description: "Short caption to display under the image (e.g. 'Concept 1 — Wild Botanic').",
          },
        },
        required: ["prompt", "caption"],
        additionalProperties: false,
      },
    },
  },
];

async function generateImage(prompt: string, apiKey: string): Promise<string | null> {
  const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "google/gemini-2.5-flash-image",
      messages: [{ role: "user", content: prompt }],
      modalities: ["image", "text"],
    }),
  });
  if (!resp.ok) {
    console.error("image gen failed", resp.status, await resp.text());
    return null;
  }
  const data = await resp.json();
  return data?.choices?.[0]?.message?.images?.[0]?.image_url?.url ?? null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { messages } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY not configured");

    const convo: Msg[] = [
      { role: "system", content: SYSTEM_PROMPT },
      ...messages,
    ];

    // Loop allowing one round of tool calls before the final stream.
    let toolImages: { caption: string; url: string }[] = [];
    let safety = 0;

    while (safety++ < 3) {
      const upstream = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openai/gpt-5",
          messages: convo,
          tools,
          stream: true,
        }),
      });

      if (!upstream.ok) {
        if (upstream.status === 429)
          return new Response(JSON.stringify({ error: "Rate limit reached. Try again shortly." }), {
            status: 429,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        if (upstream.status === 402)
          return new Response(
            JSON.stringify({ error: "AI credits exhausted. Add funds in Lovable workspace settings." }),
            { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        const t = await upstream.text();
        console.error("AI gateway err", upstream.status, t);
        return new Response(JSON.stringify({ error: "AI gateway error" }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Buffer to detect tool calls. We tee so we can both inspect & stream.
      const reader = upstream.body!.getReader();
      const decoder = new TextDecoder();

      // First pass: accumulate to see if there are tool calls
      let raw = "";
      let textBuffer = "";
      const toolCalls: Record<number, { id: string; name: string; args: string }> = {};
      let assistantText = "";
      let hasToolCalls = false;

      // Stream-through transformer to client
      const stream = new ReadableStream({
        async start(controller) {
          // Re-emit any preview images already collected before this turn
          for (const img of toolImages) {
            controller.enqueue(
              new TextEncoder().encode(
                `event: image\ndata: ${JSON.stringify(img)}\n\n`
              )
            );
          }

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = decoder.decode(value, { stream: true });
            raw += chunk;
            textBuffer += chunk;

            let nl: number;
            while ((nl = textBuffer.indexOf("\n")) !== -1) {
              let line = textBuffer.slice(0, nl);
              textBuffer = textBuffer.slice(nl + 1);
              if (line.endsWith("\r")) line = line.slice(0, -1);
              if (!line.startsWith("data: ")) continue;
              const json = line.slice(6).trim();
              if (json === "[DONE]") break;
              try {
                const parsed = JSON.parse(json);
                const delta = parsed.choices?.[0]?.delta;
                if (delta?.content) {
                  assistantText += delta.content;
                  controller.enqueue(
                    new TextEncoder().encode(
                      `data: ${JSON.stringify({ type: "text", content: delta.content })}\n\n`
                    )
                  );
                }
                if (delta?.tool_calls) {
                  hasToolCalls = true;
                  for (const tc of delta.tool_calls) {
                    const idx = tc.index ?? 0;
                    if (!toolCalls[idx]) toolCalls[idx] = { id: "", name: "", args: "" };
                    if (tc.id) toolCalls[idx].id = tc.id;
                    if (tc.function?.name) toolCalls[idx].name = tc.function.name;
                    if (tc.function?.arguments) toolCalls[idx].args += tc.function.arguments;
                  }
                }
              } catch {
                textBuffer = line + "\n" + textBuffer;
                break;
              }
            }
          }

          if (!hasToolCalls) {
            controller.enqueue(new TextEncoder().encode(`data: [DONE]\n\n`));
            controller.close();
            return;
          }

          // Run tools server-side, then signal client to expect another round
          const assistantMsg: Msg = {
            role: "assistant",
            content: assistantText,
            tool_calls: Object.values(toolCalls).map((tc) => ({
              id: tc.id,
              type: "function",
              function: { name: tc.name, arguments: tc.args },
            })),
          };
          convo.push(assistantMsg);

          for (const tc of Object.values(toolCalls)) {
            if (tc.name === "generate_design_preview") {
              try {
                const args = JSON.parse(tc.args || "{}");
                const url = await generateImage(args.prompt, LOVABLE_API_KEY);
                if (url) {
                  const img = { caption: args.caption || "Design preview", url };
                  toolImages.push(img);
                  controller.enqueue(
                    new TextEncoder().encode(
                      `event: image\ndata: ${JSON.stringify(img)}\n\n`
                    )
                  );
                }
                convo.push({
                  role: "tool",
                  tool_call_id: tc.id,
                  content: url ? "Image generated and shown to the user." : "Image generation failed.",
                });
              } catch (e) {
                convo.push({
                  role: "tool",
                  tool_call_id: tc.id,
                  content: "Image tool error: " + (e as Error).message,
                });
              }
            }
          }

          // Continue with another model turn — done by re-running the outer loop logic
          // We close this stream segment and let the wrapper continue. For simplicity,
          // recursively pump the next round into the same controller.
          await pumpFollowup(controller);
          controller.enqueue(new TextEncoder().encode(`data: [DONE]\n\n`));
          controller.close();
        },
      });

      async function pumpFollowup(controller: ReadableStreamDefaultController) {
        const followup = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "openai/gpt-5",
            messages: convo,
            stream: true,
          }),
        });
        if (!followup.ok || !followup.body) return;
        const r = followup.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await r.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) !== -1) {
            let line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (line.endsWith("\r")) line = line.slice(0, -1);
            if (!line.startsWith("data: ")) continue;
            const json = line.slice(6).trim();
            if (json === "[DONE]") return;
            try {
              const parsed = JSON.parse(json);
              const c = parsed.choices?.[0]?.delta?.content;
              if (c) {
                controller.enqueue(
                  new TextEncoder().encode(
                    `data: ${JSON.stringify({ type: "text", content: c })}\n\n`
                  )
                );
              }
            } catch {
              buf = line + "\n" + buf;
              break;
            }
          }
        }
      }

      return new Response(stream, {
        headers: {
          ...corsHeaders,
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        },
      });
    }

    return new Response(JSON.stringify({ error: "Tool loop exceeded" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("chat error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
