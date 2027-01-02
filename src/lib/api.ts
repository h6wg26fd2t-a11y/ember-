import type {
  AuthUser,
  BootstrapPayload,
  Category,
  Channel,
  ChannelKind,
  DirectConversation,
  Friendship,
  GamingParty,
  Message,
  MessageAttachment,
  NotificationCategory,
  PulseItem,
  Role,
  Server,
  ServerInvite,
  ServerSnapshot,
  SmartRoomMode,
} from '../types/ember.ts';

let memoryToken: string | null = null;

export function setMemoryToken(token: string | null): void {
  memoryToken = token;
}

export function getMemoryToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export type BusinessAIRecommendation = {
  id: string;
  title: string;
  evidence: string;
  recommendation: string;
  nextAction: string;
  actionType: 'draft_campaign' | 'edit_website_copy' | 'review_orders' | 'review_stock' | 'prepare_checklist';
  actionPayload: { task: string; product?: string; draftTitle?: string; draftBody?: string; cta?: string; audience?: string; channel?: 'instagram' | 'facebook' | 'google' | 'tiktok' };
  metric: string;
  confidence: 'low' | 'medium' | 'high';
  status: 'pending' | 'approved' | 'dismissed' | 'prepared';
  generatedAt: string;
  preparedAt?: string;
  decidedAt?: string;
  decidedBy?: string;
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'ember',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (memoryToken) {
    headers['Authorization'] = `Bearer ${memoryToken}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || 'Request failed.', res.status);
  }
  return data as T;
}

export const api = {
  // Auth
  register: (payload: { email: string; username: string; displayName: string; password: string }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  me: () => request<{ user: AuthUser }>('/api/auth/me'),

  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string; deliveryConfigured?: boolean }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (payload: { email: string; code: string; newPassword: string }) =>
    request<{ ok: boolean; token: string; user: AuthUser }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  bootstrap: () => request<BootstrapPayload>('/api/bootstrap'),

  getPayPalConfig: () => request<{ enabled: boolean; clientId: string | null; workspaceId: string; userId: string; canManageBilling: boolean; environment: 'sandbox' | 'live'; proPlanId: string | null; businessPlanId: string | null; currentPlan: 'free' | 'pro' | 'business'; subscriptionStatus: string | null; founderAccess?: boolean }>('/api/billing/paypal/config'),
  createPayPalSubscription: (plan: 'pro' | 'business') => request<{ subscriptionId: string; approvalUrl: string }>('/api/billing/paypal/create', { method: 'POST', body: JSON.stringify({ plan }) }),
  activatePayPalSubscription: (payload: { subscriptionId: string; plan: 'pro' | 'business' }) => request<{ ok: boolean; plan: 'pro' | 'business'; status: string }>('/api/billing/paypal/activate', { method: 'POST', body: JSON.stringify(payload) }),
  cancelPayPalSubscription: () => request<{ ok: boolean; status: string }>('/api/billing/paypal/cancel', { method: 'POST' }),

  getBusinessWorkspace: () => request<{ workspace: { id: string; name: string; ownerId: string; createdAt: string; updatedAt: string }; membership: { workspaceId: string; userId: string; role: 'owner' | 'admin' | 'member'; joinedAt: string } }>('/api/business/workspace'),

  getBusinessOnboarding: () => request<{ completed: boolean; completedAt: string | null; projects: Array<{ id: string; workspaceId: string; name: string; description: string; type: string; status: 'active' | 'paused' | 'completed'; createdAt: string; updatedAt: string }>; goals: Array<{ id: string; workspaceId: string; projectId: string; title: string; target: number; currency: string; dueDate: string | null; createdAt: string; updatedAt: string }> }>('/api/business/onboarding'),

  completeBusinessOnboarding: (payload: { projectName: string; description: string; projectType: string; goalTitle: string; goalTarget: number; dueDate: string }) =>
    request<{ completed: boolean; completedAt: string | null; projects: Array<{ id: string; workspaceId: string; name: string; description: string; type: string; status: 'active' | 'paused' | 'completed'; createdAt: string; updatedAt: string }>; goals: Array<{ id: string; workspaceId: string; projectId: string; title: string; target: number; currency: string; dueDate: string | null; createdAt: string; updatedAt: string }> }>('/api/business/onboarding', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateBusinessProjectStatus: (projectId: string, status: 'active' | 'paused' | 'completed') =>
    request<{ project: { id: string; workspaceId: string; name: string; description: string; type: string; status: 'active' | 'paused' | 'completed'; createdAt: string; updatedAt: string } }>(`/api/business/projects/${encodeURIComponent(projectId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  updateBusinessWorkspace: (name: string) => request<{ workspace: { id: string; name: string; ownerId: string; createdAt: string; updatedAt: string }; membership: { workspaceId: string; userId: string; role: 'owner' | 'admin' | 'member'; joinedAt: string } }>('/api/business/workspace', {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  }),

  listBusinessWorkspaces: () => request<{ workspaces: Array<{ workspace: { id: string; name: string; ownerId: string }; membership: { role: 'owner'|'admin'|'member'; userId: string; workspaceId: string }; active: boolean }> }>('/api/business/workspaces'),
  selectBusinessWorkspace: (workspaceId: string) => request<{ workspace: { id: string; name: string }; membership: { role: 'owner'|'admin'|'member'; userId: string; workspaceId: string } }>('/api/business/workspaces/active', { method: 'POST', body: JSON.stringify({ workspaceId }) }),
  getBusinessWorkspaceMembers: () => request<{ members: Array<{ userId: string; username: string; displayName: string; email: string; role: 'owner' | 'admin' | 'member'; joinedAt: string }>; invites: Array<{ id: string; workspaceId: string; email: string; role: 'admin' | 'member'; invitedBy: string; createdAt: string; expiresAt: string; acceptedAt: string | null }> }>('/api/business/workspace/members'),
  inviteBusinessMember: (email: string, role: 'admin' | 'member') => request<{ invite: { id: string; email: string; role: 'admin' | 'member'; expiresAt: string }; token: string }>('/api/business/workspace/invites', { method: 'POST', body: JSON.stringify({ email, role }) }),
  acceptBusinessInvite: (token: string) => request<{ workspace: { id: string; name: string }; membership: { workspaceId: string; userId: string; role: 'admin'|'member'; joinedAt: string } }>('/api/business/workspace/invites/accept', { method: 'POST', body: JSON.stringify({ token }) }),
  updateBusinessMemberRole: (userId: string, role: 'admin' | 'member') => request<{ member: unknown }>(`/api/business/workspace/members/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ role }) }),
  removeBusinessMember: (userId: string) => request<{ ok: boolean }>(`/api/business/workspace/members/${encodeURIComponent(userId)}`, { method: 'DELETE' }),

  getBusinessOrders: () => request<{ orders: Array<{ id: string; siteSlug: string; customer: { name: string; email: string; phone: string; address: string; note: string }; items: Array<{ productName: string; quantity: number; priceLabel: string }>; status: 'pending'|'confirmed'|'processing'|'shipped'|'completed'|'cancelled'; createdAt: string; updatedAt: string }> }>('/api/business/orders'),
  updateBusinessOrderStatus: (orderId: string, status: 'pending'|'confirmed'|'processing'|'shipped'|'completed'|'cancelled') => request<{ order: { id: string; status: string; updatedAt: string } }>(`/api/business/orders/${encodeURIComponent(orderId)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  submitPublicBusinessOrder: (slug: string, payload: { customer: { name: string; email: string; phone?: string; address: string; note?: string }; items: Array<{ productIndex: number; quantity: number }> }) => request<{ ok: boolean; orderId: string; reference: string }>(`/api/public/sites/${encodeURIComponent(slug)}/orders`, { method: 'POST', body: JSON.stringify(payload) }),

  getBusinessWebsiteDraft: (projectId?: string) => request<{ draft: Record<string, unknown> | null; updatedAt: string | null; publishedUrl: string | null; publishedAt: string | null; needsRepublish: boolean }>('/api/business/website/draft' + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : '')),
  publishBusinessWebsite: (draft: Record<string, unknown>, projectId?: string) => request<{ ok: boolean; slug: string; url: string; publishedAt: string }>('/api/business/website/publish', { method: 'POST', body: JSON.stringify({ draft, projectId }) }),
  saveBusinessWebsiteDraft: (draft: Record<string, unknown>, projectId?: string) => request<{ ok: boolean; updatedAt: string }>('/api/business/website/draft', {
    method: 'PUT',
    body: JSON.stringify({ draft, projectId }),
  }),

  generateBusinessWebsiteCopy: (brief: { brand: string; category: string; audience: string; offer: string; currentHeadline?: string; currentDescription?: string; editInstruction?: string; userPrompt?: string; currentDraft?: Record<string, unknown>; conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }> }) =>
    request<{ copy: { brand: string; category: string; audience: string; offer: string; message: string; heroLayout: 'split' | 'centered' | 'image-first'; heroImagePosition?: 'center' | 'top' | 'bottom'; showAbout?: boolean; showContact?: boolean; seoTitle?: string; seoDescription?: string; changedFields: string[]; headline: string; description: string; cta: string; aboutHeadline: string; aboutDescription: string; productSectionHeadline: string; accent: string; animation: 'fade' | 'float' | 'stagger'; valueHeadline: string; valueDescription: string; closingHeadline: string; closingDescription: string; sections: Array<{ eyebrow: string; title: string; body: string; style?: 'editorial' | 'highlight' | 'minimal' }> }; provider: 'gemini' }>('/api/business/website/generate', {
      method: 'POST',
      body: JSON.stringify({ brief }),
    }),

  generateBusinessAdCopy: (brief: { businessName: string; product: string; audience: string; offer: string; goal: 'sales' | 'traffic' | 'awareness'; platform: string; tone: string }) =>
    request<{ copy: { headline: string; body: string; cta: string; hashtags: string[]; creativeDirection: string }; provider: 'gemini' }>('/api/business/ads/copy/generate', {
      method: 'POST',
      body: JSON.stringify({ brief }),
      signal: AbortSignal.timeout(90_000),
    }),

  getBusinessMarketingDraft: (projectId?: string) =>
    request<{ draft: Record<string, unknown> | null; updatedAt: string | null }>('/api/business/marketing/draft' + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : '')),

  saveBusinessMarketingDraft: (draft: Record<string, unknown>, projectId?: string) =>
    request<{ ok: boolean; updatedAt: string }>('/api/business/marketing/draft', {
      method: 'PUT',
      body: JSON.stringify({ draft, projectId }),
    }),

  generateBusinessAdImage: (payload: { prompt: string; aspectRatio: '1:1' | '4:5' | '9:16' | '16:9'; confirmCost: true; imageDataUrl?: string; inspirationUrl?: string }) =>
    request<{ imageDataUrl: string; mimeType: string; model: string }>('/api/business/ads/image/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(100_000),
    }),

  generateBusinessAdVideo: (payload: { prompt: string; duration: number; aspectRatio: '9:16' | '16:9'; confirmCost: true; imageDataUrl?: string; inspirationUrl?: string }) =>
    request<{ videoData: string; mimeType: 'video/mp4'; model: string }>('/api/business/ads/video/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(180_000),
    }),

  getBusinessAIHistory: (projectId?: string) =>
    request<{ messages: Array<{ role: 'user' | 'model'; content: string }> }>('/api/business/ai/history' + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : '')),

  clearBusinessAIHistory: (projectId?: string) =>
    request<{ ok: boolean }>('/api/business/ai/history' + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''), { method: 'DELETE' }),

  chatWithBusinessAI: (messages: Array<{ role: 'user' | 'model'; content: string }>, projectId?: string) =>
    request<{ reply: string; provider: 'gemini' }>('/api/business/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ messages, projectId }),
      // Prevent a stalled upstream AI request from leaving the chat waiting forever.
      signal: AbortSignal.timeout(90_000),
    }),

  diagnoseBusinessAI: () =>
    request<{ ok: boolean; configured?: boolean; provider?: string; model?: string; code?: string; providerStatus?: number | null; error?: string; detail?: string; message?: string }>('/api/business/ai/diagnostics', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getBusinessIntegrations: (projectId?: string) => request<{ integrations: Array<{ provider: 'shopify' | 'woocommerce'; projectId: string | null; storeUrl: string; connectedAt: string; lastTestedAt: string | null; lastSyncedAt: string | null; lastSyncCount: number }>; encryptionConfigured: boolean }>('/api/business/integrations' + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : '')),
  connectBusinessStore: (provider: 'shopify' | 'woocommerce', payload: { storeUrl: string; projectId?: string; accessToken?: string; consumerKey?: string; consumerSecret?: string }) =>
    request<{ integration: { provider: 'shopify' | 'woocommerce'; projectId: string | null; storeUrl: string; connectedAt: string; lastTestedAt: string | null; lastSyncedAt: string | null; lastSyncCount: number } }>(`/api/business/integrations/${provider}/connect`, { method: 'POST', body: JSON.stringify(payload) }),
  syncBusinessStore: (provider: 'shopify' | 'woocommerce', projectId?: string) =>
    request<{ imported: number; importedAt: string; source: string }>(`/api/business/integrations/${provider}/sync`, { method: 'POST', body: JSON.stringify({ projectId }) }),
  disconnectBusinessStore: (provider: 'shopify' | 'woocommerce', projectId?: string) =>
    request<{ ok: boolean }>(`/api/business/integrations/${provider}` + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''), { method: 'DELETE' }),

  exportBusinessWorkspaceBackup: () => request<Record<string, unknown>>('/api/business/backup'),

  getBusinessSales: (projectId?: string) => request<{ dataset: { workspaceId: string; importedBy: string; filename: string; importedAt: string; rows: Array<{ orderId: string; date: string; total: number; currency: string; product?: string; cost?: number; expenses?: number }> } | null }>('/api/business/sales' + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : '')),

  getBusinessAutomation: (projectId?: string) => request<{ automation: { workspaceId: string; weeklySummaryEnabled: boolean; updatedAt: string; aiRecommendation?: BusinessAIRecommendation; actionDecisions?: Record<string, { status: 'approved' | 'dismissed'; decidedBy: string; decidedAt: string }>; lastRun: null | { ranAt: string; periodStart: string; periodEnd: string; currency: string; revenue: number; orders: number; averageOrderValue: number; topProduct: string | null; topProductRevenue: number; actions?: Array<{ id: string; title: string; evidence: string; recommendation: string; confidence: 'low' | 'medium' | 'high' }> } } }>( '/api/business/automations' + (projectId ? `?projectId=${encodeURIComponent(projectId)}` : '') ),

  generateBusinessAIRecommendation: (projectId?: string) => request<{ recommendation: BusinessAIRecommendation }>('/api/business/ai/recommendation/generate', { method: 'POST', body: JSON.stringify({ projectId }) }),

  decideBusinessAIRecommendation: (recommendationId: string, status: 'approved' | 'dismissed', projectId?: string) => request<{ recommendation: BusinessAIRecommendation; executed: false }>(`/api/business/ai/recommendation/${encodeURIComponent(recommendationId)}/decision`, { method: 'PATCH', body: JSON.stringify({ status, projectId }) }),

  markBusinessAIRecommendationPrepared: (recommendationId: string, projectId?: string) => request<{ recommendation: BusinessAIRecommendation }>(`/api/business/ai/recommendation/${encodeURIComponent(recommendationId)}/prepared`, { method: 'PATCH', body: JSON.stringify({ projectId }) }),

  setBusinessActionDecision: (actionId: string, status: 'approved' | 'dismissed', projectId?: string) => request<{ decision: { status: 'approved' | 'dismissed'; decidedBy: string; decidedAt: string } }>(`/api/business/actions/${encodeURIComponent(actionId)}/decision`, { method: 'PATCH', body: JSON.stringify({ status, projectId }) }),

  updateBusinessAutomation: (weeklySummaryEnabled: boolean, projectId?: string) => request<{ automation: { workspaceId: string; weeklySummaryEnabled: boolean; updatedAt: string; lastRun: null | { ranAt: string; periodStart: string; periodEnd: string; currency: string; revenue: number; orders: number; averageOrderValue: number; topProduct: string | null; topProductRevenue: number; actions?: Array<{ id: string; title: string; evidence: string; recommendation: string; confidence: 'low' | 'medium' | 'high' }> } } }>('/api/business/automations', {
    method: 'PATCH',
    body: JSON.stringify({ weeklySummaryEnabled, projectId }),
  }),

  runBusinessAutomation: (projectId?: string) => request<{ report: { ranAt: string; periodStart: string; periodEnd: string; currency: string; revenue: number; orders: number; averageOrderValue: number; topProduct: string | null; topProductRevenue: number }; source: 'workspace-sales' | 'no-sales-data' }>('/api/business/automations/run', { method: 'POST', body: JSON.stringify({ projectId }) }),

  importBusinessSales: (csv: string, filename: string, projectId?: string) => request<{ dataset: { workspaceId: string; importedBy: string; filename: string; importedAt: string; rows: Array<{ orderId: string; date: string; total: number; currency: string; product?: string; cost?: number; expenses?: number }> }; metrics: { currency: string; revenue: number; orders: number; averageOrderValue: number } }>('/api/business/sales/import', {
    method: 'POST',
    body: JSON.stringify({ csv, filename, projectId }),
  }),



  // Discovery & Pulse
  discover: (q?: string, category?: string) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (category) params.set('category', category);
    return request<{ servers: Server[]; parties: GamingParty[] }>(`/api/discover?${params.toString()}`);
  },

  getPulse: () => request<{ pulse: PulseItem[] }>('/api/pulse'),

  // Gaming Parties
  getParties: () => request<{ parties: GamingParty[] }>('/api/parties'),

  createParty: (payload: {
    game: string;
    title?: string;
    mode?: string;
    maxSize?: number;
    serverId?: string | null;
    voiceChannelId?: string | null;
  }) =>
    request<{ party: GamingParty }>('/api/parties', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  joinParty: (partyId: string) =>
    request<{ party: GamingParty }>(`/api/parties/${encodeURIComponent(partyId)}/join`, {
      method: 'POST',
    }),

  leaveParty: (partyId: string) =>
    request<{ ok: boolean; party: GamingParty }>(`/api/parties/${encodeURIComponent(partyId)}/leave`, {
      method: 'POST',
    }),

  // Uploads (images, documents, voice messages)
  uploadFile: async (file: File | Blob, options?: { name?: string; durationSec?: number }): Promise<MessageAttachment> => {
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read file.'));
      reader.readAsDataURL(file);
    });
    const name = options?.name || (file instanceof File ? file.name : 'attachment');
    const mimeType = (file.type || 'application/octet-stream').split(';')[0].trim();
    const res = await request<{ attachment: MessageAttachment }>('/api/upload', {
      method: 'POST',
      body: JSON.stringify({
        name,
        mimeType,
        dataBase64,
        durationSec: options?.durationSec,
      }),
    });
    return res.attachment;
  },

  // User Profile, Game Activity & Reports
  updateProfile: (payload: Record<string, unknown>) =>
    request<{ user: AuthUser }>('/api/users/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/users/me/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  searchUsers: (q: string) =>
    request<{ users: AuthUser[] }>(`/api/users/search?q=${encodeURIComponent(q)}`),

  blockUser: (userId: string) =>
    request<{ blockedUserIds: string[] }>(`/api/users/${encodeURIComponent(userId)}/block`, {
      method: 'POST',
    }),

  unblockUser: (userId: string) =>
    request<{ blockedUserIds: string[] }>(`/api/users/${encodeURIComponent(userId)}/block`, {
      method: 'DELETE',
    }),

  submitReport: (payload: { targetUserId: string; serverId?: string | null; reason: string; details?: string }) =>
    request<{ ok: boolean; reportId: string }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateReportStatus: (serverId: string, reportId: string, status: 'open' | 'reviewed' | 'dismissed') =>
    request<{ ok: boolean }>(
      `/api/servers/${encodeURIComponent(serverId)}/reports/${encodeURIComponent(reportId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    ),

  // Servers
  createServer: (payload: {
    name: string;
    description: string;
    iconUrl?: string | null;
    template: 'community' | 'gaming' | 'blank';
    isPublic?: boolean;
    category?: string;
    tags?: string[];
  }) =>
    request<ServerSnapshot>('/api/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  joinPublicServer: (serverId: string) =>
    request<ServerSnapshot>(`/api/servers/${encodeURIComponent(serverId)}/join`, {
      method: 'POST',
    }),

  getServer: (serverId: string) =>
    request<ServerSnapshot>(`/api/servers/${encodeURIComponent(serverId)}`),

  updateServer: (
    serverId: string,
    payload: {
      name?: string;
      description?: string;
      iconUrl?: string | null;
      isPublic?: boolean;
      category?: string;
      tags?: string[];
    }
  ) =>
    request<ServerSnapshot>(`/api/servers/${encodeURIComponent(serverId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteServer: (serverId: string) =>
    request<{ ok: boolean }>(`/api/servers/${encodeURIComponent(serverId)}`, { method: 'DELETE' }),

  leaveServer: (serverId: string) =>
    request<{ ok: boolean }>(`/api/servers/${encodeURIComponent(serverId)}/leave`, { method: 'POST' }),

  kickMember: (serverId: string, userId: string) =>
    request<{ ok: boolean }>(`/api/servers/${encodeURIComponent(serverId)}/members/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),

  updateMember: (serverId: string, userId: string, payload: { roleIds?: string[]; nickname?: string | null }) =>
    request<{ ok: boolean }>(`/api/servers/${encodeURIComponent(serverId)}/members/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Roles
  createRole: (serverId: string, payload: { name: string; color: string; permissions: Record<string, boolean> }) =>
    request<{ role: Role }>(`/api/servers/${encodeURIComponent(serverId)}/roles`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateRole: (
    serverId: string,
    roleId: string,
    payload: { name?: string; color?: string; permissions?: Record<string, boolean> }
  ) =>
    request<{ role: Role }>(`/api/servers/${encodeURIComponent(serverId)}/roles/${encodeURIComponent(roleId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteRole: (serverId: string, roleId: string) =>
    request<{ ok: boolean }>(`/api/servers/${encodeURIComponent(serverId)}/roles/${encodeURIComponent(roleId)}`, {
      method: 'DELETE',
    }),

  // Invites
  createInvite: (serverId: string, payload?: { maxUses?: number | null; expiresInHours?: number | null }) =>
    request<{ invite: ServerInvite }>(`/api/servers/${encodeURIComponent(serverId)}/invites`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  joinInvite: (code: string) =>
    request<ServerSnapshot>(`/api/invites/${encodeURIComponent(code)}/join`, { method: 'POST' }),

  // Categories, Channels & Smart Rooms
  createCategory: (serverId: string, name: string) =>
    request<{ category: Category }>(`/api/servers/${encodeURIComponent(serverId)}/categories`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  deleteCategory: (serverId: string, categoryId: string) =>
    request<{ ok: boolean }>(
      `/api/servers/${encodeURIComponent(serverId)}/categories/${encodeURIComponent(categoryId)}`,
      { method: 'DELETE' }
    ),

  createChannel: (
    serverId: string,
    payload: {
      name: string;
      topic?: string;
      kind?: ChannelKind;
      smartMode?: SmartRoomMode;
      categoryId?: string | null;
      isPrivate?: boolean;
      allowedRoleIds?: string[];
    }
  ) =>
    request<{ channel: Channel }>(`/api/servers/${encodeURIComponent(serverId)}/channels`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createSmartRoom: (
    serverId: string,
    payload: { title: string; mode: SmartRoomMode; createVoice: boolean }
  ) =>
    request<{ textChannel: Channel; voiceChannel: Channel | null }>(
      `/api/servers/${encodeURIComponent(serverId)}/smart-room`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateChannel: (
    serverId: string,
    channelId: string,
    payload: Partial<
      Pick<Channel, 'name' | 'topic' | 'isPrivate' | 'categoryId' | 'allowedRoleIds' | 'smartMode' | 'overrides'>
    >
  ) =>
    request<{ channel: Channel }>(
      `/api/servers/${encodeURIComponent(serverId)}/channels/${encodeURIComponent(channelId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deleteChannel: (serverId: string, channelId: string) =>
    request<{ ok: boolean }>(
      `/api/servers/${encodeURIComponent(serverId)}/channels/${encodeURIComponent(channelId)}`,
      { method: 'DELETE' }
    ),

  // Messages & Pins
  getMessages: (scopeType: 'channel' | 'dm', scopeId: string, q?: string, pinned = false) => {
    const params = new URLSearchParams({ limit: '100' });
    if (q) params.set('q', q);
    if (pinned) params.set('pinned', 'true');
    return request<{ messages: Message[] }>(
      `/api/messages/${scopeType}/${encodeURIComponent(scopeId)}?${params.toString()}`
    );
  },

  sendMessage: (
    scopeType: 'channel' | 'dm',
    scopeId: string,
    payload: { content: string; attachments?: MessageAttachment[]; replyToId?: string | null }
  ) =>
    request<{ message: Message }>(`/api/messages/${scopeType}/${encodeURIComponent(scopeId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  togglePinMessage: (messageId: string) =>
    request<{ message: Message }>(`/api/messages/${encodeURIComponent(messageId)}/pin`, {
      method: 'POST',
    }),

  editMessage: (messageId: string, content: string) =>
    request<{ message: Message }>(`/api/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    }),

  deleteMessage: (messageId: string) =>
    request<{ ok: boolean }>(`/api/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' }),

  toggleReaction: (messageId: string, emoji: string) =>
    request<{ reactions: Message['reactions'] }>(`/api/messages/${encodeURIComponent(messageId)}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    }),

  markRead: (scopeId: string) =>
    request<{ scopeId: string; readAt: string }>(`/api/read/${encodeURIComponent(scopeId)}`, {
      method: 'POST',
    }),

  // Friends & DMs
  getFriends: () => request<{ friendships: Friendship[] }>('/api/friends'),

  sendFriendRequest: (payload: { username?: string; userId?: string }) =>
    request<{ friendship: Friendship }>('/api/friends/request', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  acceptFriendRequest: (friendshipId: string) =>
    request<{ friendship: Friendship }>(`/api/friends/${encodeURIComponent(friendshipId)}/accept`, {
      method: 'POST',
    }),

  removeFriendship: (friendshipId: string) =>
    request<{ ok: boolean }>(`/api/friends/${encodeURIComponent(friendshipId)}`, { method: 'DELETE' }),

  getConversations: () => request<{ conversations: DirectConversation[] }>('/api/conversations'),

  createConversation: (payload: { participantIds: string[]; name?: string; isGroup?: boolean }) =>
    request<{ conversation: DirectConversation }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Notifications
  markAllNotificationsRead: (category?: NotificationCategory) =>
    request<{ ok: boolean }>('/api/notifications/read-all', {
      method: 'POST',
      body: JSON.stringify(category ? { category } : {}),
    }),

  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),
};
