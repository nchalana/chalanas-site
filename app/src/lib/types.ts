export type Status = "client" | "prospect";

export interface Timestamp {
  seconds: number;
  toDate?: () => Date;
}

export interface Company {
  id: string;
  name: string;
  type: Status;
  industry?: string;
  website?: string;
  email?: string;
  phone?: string;
  city?: string;
  state?: string;
  country?: string;
  notes?: string;
  source?: string;
  radar?: { placeId?: string; fitScore?: number | null; revenue?: Revenue | null; searchId?: string | null };
  /** When it became a client (prospect → client), for conversion KPIs. */
  wonAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Contact {
  id: string;
  name: string;
  title?: string;
  email?: string;
  phone?: string;
  mobile?: string;
  companyId?: string;
  companyName?: string;
  city?: string;
  state?: string;
  country?: string;
  status: Status;
  source?: string;
  emailSource?: string;
  whatsapp?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type Role = "owner" | "admin" | "member";

export interface RadarProfile {
  offer: string;
  decisionMakers: string;
  exception: string;
  qualifiers: string;
  english: boolean;
  minRevenue?: number;
  enterpriseMin: number;
  midMin: number;
  regions: { name: string; places: string }[];
  /** Targets from the brief, for Reports: meetings a day, client conversion %, companies researched per one contacted. */
  kpis?: { meetingsPerDay: [number, number]; conversion: [number, number]; researchPerContact: number };
}

export interface Workspace {
  name: string;
  ownerUid: string;
  members: Record<string, Role>;
  radarProfile?: RadarProfile;
}

export interface Profile {
  displayName: string;
  email: string;
  title: string;
  phone: string;
  company: string;
  workspaceId: string;
}

export interface Revenue {
  min: number;
  max: number;
  confidence: "low" | "medium" | "high";
  basis: string;
}
