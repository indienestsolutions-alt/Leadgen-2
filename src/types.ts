export interface Lead {
  id: string;
  userId: string;
  name: string;
  email?: string;
  phone?: string;
  location?: string;
  website?: string;
  description?: string;
  source: 'google_search' | 'google_maps';
  sourceUrl?: string;
  extractedAt: number;
  details?: Record<string, string>;
}

export interface SearchHistoryItem {
  id: string;
  userId: string;
  timestamp: number;
  params: SearchParams;
  resultsCount: number;
  results?: Lead[];
}

export interface SearchParams {
  query: string;
  location: string;
  targetPerson?: string;
  requiredFields: string[];
  tool: 'google_search' | 'google_maps';
  smartExpand?: boolean;
  latLng?: {
    latitude: number;
    longitude: number;
  };
}

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}
