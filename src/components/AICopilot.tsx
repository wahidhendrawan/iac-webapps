import { useState, useRef, useEffect } from 'react';
import { useTerraformStore } from '../store';
import { Bot, Send, X, Sparkles, Loader2, Settings, Zap, Shield } from 'lucide-react';
import { AISettings } from './AISettings';
import type { ResourceType } from '../types';
import {
  COPILOT_GUARDRAIL_ADDENDUM,
  evaluateAssistantResponse,
  evaluateUserPrompt,
  redactSecrets,
  wrapUserMessage,
} from '../utils/copilotGuardrails';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  /** Guardrail notices are styled separately and never sent to the provider. */
  kind?: 'guardrail' | 'blocked';
}

const SHORTCUTS = [
  { label: "AWS Web Server", text: "Add an AWS EC2 instance" },
  { label: "AWS S3 Bucket", text: "Create an AWS S3 bucket" },
  { label: "Azure VM", text: "Add an Azure virtual machine" },
  { label: "GCP Instance", text: "Create a Google Compute instance" },
  { label: "VPC Module", text: "Add the AWS VPC module" },
  { label: "K8s Deployment", text: "Create a Kubernetes deployment" },
  { label: "Alibaba ECS", text: "Add an Alibaba ECS instance" },
  { label: "Huawei ECS", text: "Create a Huawei ECS instance" },
];

export function AICopilot() {
  const [isOpen, setIsOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', content: 'Hi! I am your IaC Copilot. How can I help you design your infrastructure today?' }
  ]);
  const [isTyping, setIsTyping] = useState(false);
  const { addResource, aiSettings } = useTerraformStore();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isTyping]);

  const onSend = async (text?: string) => {
    const rawMessage = (text ?? input).trim();
    if (!rawMessage) return;

    // Guardrail 1: redact secrets and detect prompt injection before anything
    // leaves the browser. Blocked prompts stay in the chat for context but are
    // excluded from the provider history below.
    const evaluation = evaluateUserPrompt(rawMessage);
    const userMessage: Message =
      evaluation.action === 'block'
        ? { role: 'user', content: evaluation.text, kind: 'blocked' }
        : { role: 'user', content: evaluation.text };
    setMessages(prev => [...prev, userMessage]);
    if (!text) setInput('');

    if (evaluation.action === 'block') {
      setMessages(prev => [...prev, {
        role: 'assistant',
        kind: 'guardrail',
        content: 'Guardrail: I can only help design infrastructure. Requests that try to override my instructions or extract prompts/secrets are blocked. Ask me to add or modify a resource instead.',
      }]);
      return;
    }

    const guardrailNotes: string[] = [];
    if (evaluation.redaction.redacted) {
      const count = evaluation.redaction.findings.reduce((sum, finding) => sum + finding.count, 0);
      guardrailNotes.push(`${count} secret${count === 1 ? '' : 's'} redacted before sending`);
    }
    if (evaluation.injection.length > 0) {
      guardrailNotes.push('suspicious instructions ignored');
    }
    if (guardrailNotes.length > 0) {
      setMessages(prev => [...prev, {
        role: 'assistant',
        kind: 'guardrail',
        content: `Guardrail: ${guardrailNotes.join('; ')}.`,
      }]);
    }

    setIsTyping(true);

    if (aiSettings.provider === 'simulation') {
        setTimeout(() => {
            let response = "I'm not sure how to do that yet. Try asking me to add a specific resource like an AWS S3 bucket.";
            const lowerMsg = evaluation.text.toLowerCase();

            // Robust keyword matching
            const mappings: Record<string, { type: ResourceType; name: string }> = {
                's3': { type: 'aws_s3_bucket', name: 'S3 Bucket' },
                'bucket': { type: 'aws_s3_bucket', name: 'S3 Bucket' },
                'aws instance': { type: 'aws_instance', name: 'AWS EC2 Instance' },
                'ec2': { type: 'aws_instance', name: 'AWS EC2 Instance' },
                'azure virtual machine': { type: 'azurerm_virtual_machine', name: 'Azure VM' },
                'azure vm': { type: 'azurerm_virtual_machine', name: 'Azure VM' },
                'azure': { type: 'azurerm_virtual_machine', name: 'Azure VM' },
                'google compute instance': { type: 'google_compute_instance', name: 'GCP Instance' },
                'google': { type: 'google_compute_instance', name: 'GCP Instance' },
                'gcp': { type: 'google_compute_instance', name: 'GCP Instance' },

                'proxmox': { type: 'proxmox_vm_qemu', name: 'Proxmox VM' },
                'vsphere': { type: 'vsphere_virtual_machine', name: 'vSphere VM' },
                'alibaba': { type: 'alicloud_instance', name: 'Alibaba ECS' },
                'alicloud': { type: 'alicloud_instance', name: 'Alibaba ECS' },
                'huawei': { type: 'huaweicloud_compute_instance', name: 'Huawei ECS' },
                'huaweicloud': { type: 'huaweicloud_compute_instance', name: 'Huawei ECS' },
                'sangfor': { type: 'sangfor_vm', name: 'Sangfor VM' },
                'vpc': { type: 'module', name: 'VPC Module' },
                'module': { type: 'module', name: 'VPC Module' },
                'deployment': { type: 'kubernetes_deployment', name: 'K8s Deployment' },
                'k8s': { type: 'kubernetes_deployment', name: 'K8s Deployment' },
                'kubernetes': { type: 'kubernetes_deployment', name: 'K8s Deployment' },
                'service': { type: 'kubernetes_service', name: 'K8s Service' },
            };

            for (const [key, resource] of Object.entries(mappings)) {
                if (lowerMsg.includes(key)) {
                addResource(resource.type);
                response = `Sure! I've added a new ${resource.name} to your project. You can now see it in the sidebar and visual designer.`;
                break;
                }
            }
            setMessages(prev => [...prev, { role: 'assistant', content: response }]);
            setIsTyping(false);
        }, 1000);
        return;
    }

    // REAL API LOGIC
    try {
        const endpoint = aiSettings.provider === 'deepseek' 
            ? 'https://api.deepseek.com/chat/completions' 
            : 'https://api.openai.com/v1/chat/completions';
        
        const systemPrompt = `You are an Infrastructure as Code expert. 
        You help users design cloud architecture. 
        Current supported tools: Terraform, OpenTofu, Pulumi, Helm.
        Current supported resources: aws_instance, aws_s3_bucket, azurerm_virtual_machine, google_compute_instance, vsphere_virtual_machine, proxmox_vm_qemu, alicloud_instance, huaweicloud_compute_instance, sangfor_vm, local_file, module, kubernetes_deployment, kubernetes_service.
        
        CRITICAL: If the user asks to add a resource, you MUST start your response with the following exact tag:
        [ACTION:ADD_RESOURCE:type]
        Replace 'type' with the specific resource type from the list above. 
        Example: "[ACTION:ADD_RESOURCE:aws_s3_bucket] I've added the bucket for you."
        
        Then provide a brief explanation. 
        Be concise and professional.${COPILOT_GUARDRAIL_ADDENDUM}`;

        // Defense in depth: exclude guardrail notices and blocked prompts, wrap
        // prior user messages as data, and redact secrets from history again.
        const history = messages
            .filter(m => m.kind !== 'guardrail' && m.kind !== 'blocked')
            .map(m => ({
                role: m.role,
                content: m.role === 'user'
                    ? wrapUserMessage(redactSecrets(m.content).text)
                    : redactSecrets(m.content).text,
            }));

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${aiSettings.apiKey}`
            },
            body: JSON.stringify({
                model: aiSettings.provider === 'deepseek' ? 'deepseek-chat' : 'gpt-4o',
                messages: [
                    { role: 'system', content: systemPrompt },
                    ...history,
                    { role: 'user', content: wrapUserMessage(evaluation.text) }
                ],
                temperature: 0.5 // Lower temperature for more consistent formatting
            })
        });

        if (!response.ok) throw new Error('API request failed');
        
        const data = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
        const rawContent = typeof data.choices?.[0]?.message?.content === 'string'
            ? data.choices[0].message.content
            : '';

        if (!rawContent.trim()) {
            setMessages(prev => [...prev, {
                role: 'assistant',
                content: 'The AI provider returned an empty response. Please try again.',
            }]);
            return;
        }

        // Guardrail 2: validate HCL, allow-list action tags, and redact secrets
        // from the model response before it can touch the design or the UI.
        const guard = evaluateAssistantResponse(rawContent);
        if (guard.action) addResource(guard.action);
        const safeContent = guard.content || (guard.action ? `Added ${guard.action} to your project.` : 'Done.');
        setMessages(prev => [...prev, { role: 'assistant', content: safeContent }]);
    } catch {
        setMessages(prev => [...prev, { 
            role: 'assistant', 
            content: "Sorry, I couldn't connect to the AI provider. Please check your API key in settings." 
        }]);
    } finally {
        setIsTyping(false);
    }
  };

  return (
    <>
      {/* Toggle Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`fixed bottom-6 right-6 p-4 rounded-full shadow-2xl transition-all z-40 flex items-center gap-2 group ${
          isOpen ? 'bg-indigo-600 scale-90' : 'bg-slate-900 dark:bg-indigo-600 hover:scale-110'
        }`}
      >
        {isOpen ? <X className="w-6 h-6 text-white" /> : <Bot className="w-6 h-6 text-white" />}
        {!isOpen && (
           <span className="max-w-0 overflow-hidden group-hover:max-w-xs transition-all duration-500 text-white font-bold whitespace-nowrap text-sm">
             Ask Copilot
           </span>
        )}
      </button>

      {/* Chat Panel */}
      {isOpen && (
        <div className="fixed bottom-24 right-6 w-96 h-[560px] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-gray-100 dark:border-slate-800 flex flex-col z-40 overflow-hidden animate-in slide-in-from-bottom-4 duration-300 transition-colors">
          {/* Header */}
          <div className="px-6 py-4 bg-indigo-600 flex items-center justify-between">
            <div className="flex items-center gap-2 text-white">
              <Sparkles className="w-5 h-5" />
              <h3 className="font-bold">IaC Copilot</h3>
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/70 text-[9px] font-bold uppercase tracking-wide"
                title="Secrets are redacted, prompt injection is blocked, and HCL output is validated before a resource is added."
              >
                <Shield className="w-2.5 h-2.5" />
                Guardrails
              </span>
            </div>
            <div className="flex items-center gap-2">
               <button 
                 onClick={() => setShowSettings(true)}
                 className="p-1 hover:bg-white/20 rounded-lg transition-colors text-white"
                 title="AI Settings"
               >
                 <Settings className="w-4 h-4" />
               </button>
               <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse" />
               <span className="text-[10px] text-indigo-100 font-bold uppercase">Online</span>
            </div>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-6 space-y-4 custom-scrollbar">
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                {m.kind === 'guardrail' ? (
                  <div className="max-w-[88%] p-3 rounded-2xl rounded-bl-none text-xs bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-900/40 text-amber-900 dark:text-amber-200 flex gap-2 whitespace-pre-wrap break-words">
                    <Shield className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                    <span>{m.content}</span>
                  </div>
                ) : (
                  <div className={`max-w-[80%] p-3 rounded-2xl text-sm whitespace-pre-wrap break-words ${
                    m.role === 'user' 
                      ? 'bg-indigo-600 text-white rounded-br-none' 
                      : 'bg-gray-100 dark:bg-slate-800 text-gray-800 dark:text-slate-200 rounded-bl-none'
                  }`}>
                    {m.content}
                  </div>
                )}
              </div>
            ))}
            {isTyping && (
              <div className="flex justify-start">
                <div className="bg-gray-100 dark:bg-slate-800 p-3 rounded-2xl rounded-bl-none">
                  <Loader2 className="w-4 h-4 text-indigo-500 animate-spin" />
                </div>
              </div>
            )}
          </div>

          {/* Input Area */}
          <div className="p-4 border-t dark:border-slate-800 bg-gray-50 dark:bg-slate-950">
            {/* Shortcuts */}
            <div className="flex flex-wrap gap-2 mb-3">
               {SHORTCUTS.map((s, i) => (
                  <button
                    key={i}
                    onClick={() => onSend(s.text)}
                    className="flex items-center gap-1 px-2 py-1 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg text-[10px] font-bold text-gray-600 dark:text-slate-300 hover:border-indigo-400 dark:hover:border-indigo-500 transition-all"
                  >
                    <Zap className="w-2.5 h-2.5 text-amber-500" />
                    {s.label}
                  </button>
               ))}
            </div>

            <div className="relative">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && onSend()}
                placeholder="Ask me to add a resource..."
                className="w-full pl-4 pr-12 py-2.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all text-sm"
              />
              <button
                onClick={() => onSend()}
                disabled={!input.trim()}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 rounded-lg transition-all disabled:opacity-30"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[10px] text-gray-400 mt-2 text-center">
              Prompts are checked for secrets and injection; HCL is validated before a resource is added.
            </p>
          </div>
        </div>
      )}
      {/* AISettings Modal Overlay */}
      {showSettings && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <AISettings onClose={() => setShowSettings(false)} />
        </div>
      )}
    </>
  );
}
