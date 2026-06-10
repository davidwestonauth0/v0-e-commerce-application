import { AgentChat } from "@/components/agent/AgentChat"

export default function AgentPage() {
  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      <div className="border rounded-lg overflow-hidden" style={{ height: "calc(100vh - 12rem)" }}>
        <AgentChat />
      </div>
    </div>
  )
}
