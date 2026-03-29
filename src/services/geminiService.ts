import { GoogleGenAI, Type } from "@google/genai";
import { Lead, SearchParams } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export async function expandQuery(params: SearchParams): Promise<string[]> {
  const { query } = params;
  const prompt = `Given a broad lead generation request for "${query}", 
  generate 3-5 more specific, high-intent search queries that will help find more targeted leads.
  
  Example:
  Input: "Real Estate"
  Output: ["Luxury real estate marketing agencies", "Commercial real estate brokers", "Residential property management firms"]
  
  Return ONLY a JSON array of strings.`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      config: { responseMimeType: "application/json" }
    });
    return JSON.parse(response.text || "[]");
  } catch (error) {
    console.error("Error expanding query:", error);
    return [query];
  }
}

export async function extractLeads(params: SearchParams): Promise<Lead[]> {
  const { query, location, requiredFields, tool: selectedTool, smartExpand } = params;
  
  let finalQueries = [query];
  if (smartExpand) {
    const expanded = await expandQuery(params);
    if (expanded.length > 0) finalQueries = expanded;
  }

  const allLeads: Lead[] = [];
  
  for (const currentQuery of finalQueries) {
    const targetInfo = params.targetPerson ? ` specifically looking for "${params.targetPerson}" or similar roles/individuals` : '';
    const prompt = `You are a professional Lead Generation Specialist. 
    Your task is to find high-quality, real-world leads in ${location} related to the industry/niche: "${currentQuery}"${targetInfo}.
    
    CRITICAL INSTRUCTIONS:
    1. Use the provided tool (${selectedTool.replace('_', ' ')}) to find CURRENT, ACTIVE, and FRESH businesses or professionals.
    2. PRIORITIZE NEW LEADS: Look for businesses that have been recently updated, have recent reviews, or are newly listed. Avoid stale or closed businesses.
    3. For each lead, you MUST extract: ${requiredFields.join(", ")}.
    4. Only include leads where you can find at least a name and one contact method (email, phone, or website).
    5. Ensure the data is accurate and not hallucinated. If a field is not found, leave it null.
    6. Provide a brief, professional description for each lead.
    7. IMPORTANT: For each lead, provide a "sourceUrl" which is the direct link to the business website, social profile, or Google Maps entry where the information was found. This is for verification.
    8. DATA INTEGRITY: You MUST ONLY provide information that you have actually found using the tool. DO NOT make up or guess any information. If a business is not found, do not include it.
    
    Return the data as a clean JSON array of objects.
    Example format:
    [
      {
        "name": "Example Corp",
        "email": "contact@example.com",
        "phone": "+123456789",
        "location": "San Francisco, CA",
        "website": "https://example.com",
        "sourceUrl": "https://google.com/maps/...",
        "description": "A leading provider of...",
        "details": { "founded": "2010", "employees": "50" }
      }
    ]`;

    const useMaps = selectedTool === 'google_maps';
    const tool = useMaps ? { googleMaps: {} } : { googleSearch: {} };
    const toolConfig = useMaps && params.latLng ? {
      retrievalConfig: {
        latLng: params.latLng
      }
    } : undefined;

    const config: any = {
      tools: [tool],
      toolConfig,
    };

    if (!useMaps) {
      config.responseMimeType = "application/json";
      config.responseSchema = {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            email: { type: Type.STRING },
            phone: { type: Type.STRING },
            location: { type: Type.STRING },
            website: { type: Type.STRING },
            sourceUrl: { type: Type.STRING },
            description: { type: Type.STRING },
            details: { 
              type: Type.OBJECT,
              additionalProperties: { type: Type.STRING }
            }
          },
          required: ["name"]
        }
      };
    }

    try {
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt,
        config
      });

      let text = response.text || "[]";
      if (text.includes('```json')) {
        text = text.split('```json')[1].split('```')[0].trim();
      } else if (text.includes('```')) {
        text = text.split('```')[1].split('```')[0].trim();
      }

      const leadsData = JSON.parse(text);
      
      // Extract grounding metadata if available
      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
      
      const processed = leadsData.map((l: any, index: number) => {
        let sourceUrl = l.sourceUrl;
        
        // If no sourceUrl in JSON, try to find it in groundingChunks
        if (!sourceUrl && useMaps && groundingChunks) {
          // Find a matching chunk by name or website
          const matchingChunk = groundingChunks.find((chunk: any) => 
            chunk.maps?.title?.toLowerCase().includes(l.name.toLowerCase()) ||
            (l.website && chunk.maps?.uri?.includes(l.website))
          );
          if (matchingChunk?.maps?.uri) {
            sourceUrl = matchingChunk.maps.uri;
          }
        }

        return {
          ...l,
          id: `lead-${Date.now()}-${index}-${Math.random().toString(36).substr(2, 9)}`,
          source: useMaps ? 'google_maps' : 'google_search',
          sourceUrl: sourceUrl || l.sourceUrl,
          extractedAt: Date.now()
        };
      });
      allLeads.push(...processed);
    } catch (error) {
      console.error(`Error extracting leads for query "${currentQuery}":`, error);
    }
  }

  // Deduplicate leads by name or website
  const uniqueLeads = Array.from(new Map(allLeads.map(item => [item.name.toLowerCase() + (item.website || ''), item])).values());
  return uniqueLeads;
}

export async function analyzeLeads(leads: Lead[]): Promise<string> {
  const prompt = `Analyze the following real-world leads data extracted via Google Search and Google Maps. 
  Provide professional insights, market trends, and actionable recommendations for outreach.
  Focus on the quality and FRESHNESS of the leads (based on the extractedAt timestamp) and identify the most promising prospects based on their descriptions and contact availability.
  
  Leads Data:
  ${JSON.stringify(leads, null, 2)}`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
    });
    return response.text || "No analysis available.";
  } catch (error) {
    console.error("Error analyzing leads:", error);
    return "Failed to analyze leads.";
  }
}

export async function generateOutreachScript(lead: Lead): Promise<string> {
  const prompt = `Generate a professional and personalized outreach script for the following lead. 
  Provide both a follow-up email template and a short call script.
  Tailor the tone to the lead's industry and description.
  
  Lead Details:
  Name: ${lead.name}
  Location: ${lead.location || 'N/A'}
  Description: ${lead.description || 'N/A'}
  Website: ${lead.website || 'N/A'}
  
  Format the output in Markdown.`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
    });
    return response.text || "No script available.";
  } catch (error) {
    console.error("Error generating outreach script:", error);
    return "Failed to generate outreach script.";
  }
}
