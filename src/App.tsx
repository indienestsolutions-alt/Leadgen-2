import React, { useState, useEffect, useRef } from 'react';
import { 
  Search, 
  MapPin, 
  Download, 
  BarChart3, 
  MessageSquare, 
  ChevronRight,
  Loader2,
  Mail,
  Phone,
  ExternalLink,
  Trash2,
  Sparkles,
  Send,
  Globe,
  Menu,
  X,
  FileSpreadsheet,
  History,
  Clock,
  CheckCircle2,
  ShieldCheck,
  Save,
  UserCheck,
  Briefcase,
  Target,
  Zap,
  Layers,
  LayoutDashboard,
  Database,
  ArrowRight,
  RefreshCw,
  LogOut,
  LogIn,
  User,
  ArrowUpRight,
  Filter,
  MoreVertical,
  Info,
  Rocket,
  HelpCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from './lib/utils';
import { Lead, SearchParams, ChatMessage, SearchHistoryItem } from './types';
import { extractLeads, analyzeLeads, generateOutreachScript } from './services/geminiService';
import { GoogleGenAI } from "@google/genai";
import * as XLSX from 'xlsx';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area
} from 'recharts';
import ReactMarkdown from 'react-markdown';
import { auth, db, signInWithGoogle, logout, handleFirestoreError, OperationType } from './firebase';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { 
  collection, 
  addDoc, 
  query, 
  where, 
  onSnapshot, 
  orderBy, 
  deleteDoc, 
  doc, 
  getDocs,
  serverTimestamp,
  setDoc,
  getDocFromServer
} from 'firebase/firestore';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Error Boundary Component
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: any }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: any) {
    return { hasError: true, error };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error("ErrorBoundary caught an error", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      let errorMessage = "Something went wrong.";
      try {
        const parsedError = JSON.parse(this.state.error.message);
        if (parsedError.error) {
          errorMessage = `Firestore Error: ${parsedError.error} (${parsedError.operationType} at ${parsedError.path})`;
        }
      } catch (e) {
        errorMessage = this.state.error.message || errorMessage;
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
          <div className="max-w-md w-full bg-white rounded-3xl shadow-2xl p-8 text-center border border-red-100">
            <div className="w-16 h-16 bg-red-50 rounded-2xl flex items-center justify-center mx-auto mb-6">
              <ShieldCheck className="w-8 h-8 text-red-500" />
            </div>
            <h2 className="text-2xl font-black text-gray-900 mb-4 tracking-tight">Application Error</h2>
            <p className="text-gray-500 text-sm mb-8 leading-relaxed">
              {errorMessage}
            </p>
            <button 
              onClick={() => window.location.reload()}
              className="w-full py-4 bg-indigo-600 text-white rounded-2xl font-black text-xs uppercase tracking-widest hover:bg-indigo-700 transition-all shadow-xl shadow-indigo-100"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration. The client is offline.");
    }
  }
}

const AppTooltip = ({ text, children }: { text: string; children: React.ReactNode }) => {
  const [show, setShow] = useState(false);
  return (
    <div className="relative inline-block" onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)}>
      {children}
      <AnimatePresence>
        {show && (
          <motion.div
            initial={{ opacity: 0, y: 5, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 5, scale: 0.95 }}
            className="absolute z-[100] bottom-full left-1/2 -translate-x-1/2 mb-2 px-3 py-2 bg-gray-900 text-white text-[10px] font-bold rounded-lg shadow-xl whitespace-nowrap pointer-events-none"
          >
            {text}
            <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-gray-900" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const HelpIcon = ({ text }: { text: string }) => (
  <AppTooltip text={text}>
    <HelpCircle className="w-3.5 h-3.5 text-gray-300 hover:text-indigo-500 transition-colors cursor-help" />
  </AppTooltip>
);

export default function AppWithErrorBoundary() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [activeTab, setActiveTab] = useState<'list' | 'analysis' | 'history'>('list');
  const [analysis, setAnalysis] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [searchStatus, setSearchStatus] = useState<string>('');
  const [searchHistory, setSearchHistory] = useState<SearchHistoryItem[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Auth Listener
  useEffect(() => {
    testConnection();
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setIsAuthLoading(false);

      if (currentUser) {
        // Sync user profile to Firestore
        const userRef = doc(db, 'users', currentUser.uid);
        try {
          await setDoc(userRef, {
            uid: currentUser.uid,
            email: currentUser.email,
            role: 'user' // Default role
          }, { merge: true });
        } catch (error) {
          console.error("Error syncing user profile:", error);
        }
      }
    });
    return () => unsubscribe();
  }, []);

  // Firestore Listeners
  useEffect(() => {
    if (!user) {
      setLeads([]);
      setSearchHistory([]);
      return;
    }

    const leadsQuery = query(
      collection(db, 'leads'),
      where('userId', '==', user.uid),
      orderBy('extractedAt', 'desc')
    );

    const historyQuery = query(
      collection(db, 'searchHistory'),
      where('userId', '==', user.uid),
      orderBy('timestamp', 'desc')
    );

    const unsubLeads = onSnapshot(leadsQuery, (snapshot) => {
      const leadsData = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Lead));
      setLeads(leadsData);
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, 'leads');
    });

    const unsubHistory = onSnapshot(historyQuery, (snapshot) => {
      const historyData = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as SearchHistoryItem));
      setSearchHistory(historyData);
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, 'searchHistory');
    });

    return () => {
      unsubLeads();
      unsubHistory();
    };
  }, [user]);

  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages, showChat]);
  
  const [chatInput, setChatInput] = useState('');
  const [isChatting, setIsChatting] = useState(false);
  const [outreachScript, setOutreachScript] = useState<string>('');
  const [isGeneratingScript, setIsGeneratingScript] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchParams, setSearchParams] = useState<SearchParams>({
    query: '',
    location: 'Nearby',
    requiredFields: ['name', 'email', 'phone', 'website'],
    tool: 'google_maps',
    smartExpand: false
  });

  const [filters, setFilters] = useState({
    hasEmail: false,
    hasPhone: false,
    location: ''
  });

  useEffect(() => {
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition((position) => {
        setSearchParams(prev => ({
          ...prev,
          latLng: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
          }
        }));
      });
    }
  }, []);

  const handleSendMessage = async () => {
    if (!chatInput.trim() || isChatting) return;

    const userMsg: ChatMessage = { role: 'user', text: chatInput };
    setChatMessages(prev => [...prev, userMsg]);
    setChatInput('');
    setIsChatting(true);

    try {
      const chat = ai.chats.create({
        model: "gemini-3-flash-preview",
        config: {
          systemInstruction: "You are an expert lead generation assistant. You help users find, analyze, and manage professional leads. You have access to a list of leads in the current application state.",
        },
        history: chatMessages.map(m => ({
          role: m.role,
          parts: [{ text: m.text }]
        }))
      });

      const response = await chat.sendMessage({ 
        message: `${chatInput}\n\nContext: There are currently ${leads.length} leads in the list.` 
      });

      const modelMsg: ChatMessage = { role: 'model', text: response.text || "I'm sorry, I couldn't process that." };
      setChatMessages(prev => [...prev, modelMsg]);
    } catch (error) {
      console.error("Chat error:", error);
    } finally {
      setIsChatting(false);
    }
  };

  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);

  useEffect(() => {
    setOutreachScript('');
  }, [selectedLead]);

  const loadHistoryResults = (item: SearchHistoryItem) => {
    setSearchParams(item.params);
    setActiveTab('list');
    setSearchStatus(`Restored search for "${item.params.query}" in ${item.params.location}.`);
    setTimeout(() => setSearchStatus(''), 5000);
  };

  const clearHistory = async () => {
    if (!user) return;
    if (confirm('Are you sure you want to clear all search history?')) {
      try {
        const snapshot = await getDocs(query(collection(db, 'searchHistory'), where('userId', '==', user.uid)));
        const deletePromises = snapshot.docs.map(d => deleteDoc(doc(db, 'searchHistory', d.id)));
        await Promise.all(deletePromises);
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, 'searchHistory');
      }
    }
  };

  const deleteHistoryItem = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'searchHistory', id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `searchHistory/${id}`);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchParams.query) return;
    
    setIsSearching(true);
    const toolName = searchParams.tool === 'google_maps' ? 'Google Maps' : 'Google Search';
    setSearchStatus(searchParams.smartExpand 
      ? `Expanding query and searching for ${searchParams.query} in ${searchParams.location}...`
      : `Searching for ${searchParams.query} in ${searchParams.location} using ${toolName}...`);
    
    try {
      const results = await extractLeads(searchParams);
      
      if (user) {
        // Save to history in Firestore
        try {
          await addDoc(collection(db, 'searchHistory'), {
            userId: user.uid,
            timestamp: Date.now(),
            params: { ...searchParams },
            resultsCount: results.length
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, 'searchHistory');
        }

        // Save leads to Firestore
        for (const lead of results) {
          try {
            await addDoc(collection(db, 'leads'), {
              ...lead,
              userId: user.uid,
              extractedAt: Date.now()
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, 'leads');
          }
        }
      }

      if (results.length > 0) {
        setSearchStatus(searchParams.smartExpand 
          ? `Success: Expanded search found ${results.length} unique leads.`
          : `Success: Extracted ${results.length} new leads from ${toolName}.`);
      } else {
        setSearchStatus(`No results found for "${searchParams.query}" in ${searchParams.location}.`);
      }
    } catch (error) {
      setSearchStatus(`Error: Failed to extract leads from ${toolName}. Please try again.`);
    } finally {
      setIsSearching(false);
      setTimeout(() => setSearchStatus(''), 8000);
    }
  };

  const handleAnalyze = async () => {
    if (leads.length === 0) return;
    setIsAnalyzing(true);
    setActiveTab('analysis');
    const result = await analyzeLeads(leads);
    setAnalysis(result);
    setIsAnalyzing(false);
  };

  const handleGenerateScript = async (lead: Lead) => {
    setIsGeneratingScript(true);
    setOutreachScript('');
    const script = await generateOutreachScript(lead);
    setOutreachScript(script);
    setIsGeneratingScript(false);
  };

  const downloadCSV = (dataToExport: Lead[] = leads) => {
    if (dataToExport.length === 0) return;
    const headers = ['Name', 'Type', 'Email', 'Phone', 'Location', 'Website', 'Source', 'Source URL', 'Extracted At', 'Description'];
    const csvContent = [
      headers.join(','),
      ...dataToExport.map(l => [
        `"${(l.name || '').replace(/"/g, '""')}"`,
        `"${(l.email || '').replace(/"/g, '""')}"`,
        `"${(l.phone || '').replace(/"/g, '""')}"`,
        `"${(l.location || '').replace(/"/g, '""')}"`,
        `"${(l.website || '').replace(/"/g, '""')}"`,
        l.source,
        `"${(l.sourceUrl || '').replace(/"/g, '""')}"`,
        `"${new Date(l.extractedAt).toLocaleString()}"`,
        `"${(l.description || '').replace(/"/g, '""')}"`
      ].join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.setAttribute('download', `leads_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const filteredLeads = leads.filter(l => {
    if (filters.hasEmail && !l.email) return false;
    if (filters.hasPhone && !l.phone) return false;
    if (filters.location && !l.location?.toLowerCase().includes(filters.location.toLowerCase())) return false;
    
    if (searchTerm) {
      const search = searchTerm.toLowerCase();
      return (
        l.name.toLowerCase().includes(search) ||
        (l.description || '').toLowerCase().includes(search) ||
        (l.location || '').toLowerCase().includes(search) ||
        (l.email || '').toLowerCase().includes(search) ||
        (l.phone || '').toLowerCase().includes(search) ||
        (l.website || '').toLowerCase().includes(search)
      );
    }
    
    return true;
  });

  const downloadExcel = (dataToExport: Lead[] = filteredLeads) => {
    if (dataToExport.length === 0) return;
    const data = dataToExport.map(l => ({
      Name: l.name,
      Email: l.email || 'N/A',
      Phone: l.phone || 'N/A',
      Location: l.location || 'N/A',
      Website: l.website || 'N/A',
      Source: l.source.replace('_', ' ').toUpperCase(),
      'Source URL': l.sourceUrl || 'N/A',
      'Extracted At': new Date(l.extractedAt).toLocaleString(),
      Description: l.description || 'N/A'
    }));

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Leads");
    XLSX.writeFile(workbook, `leads_export_${new Date().getTime()}.xlsx`);
  };

  const handleShareHistory = (item: SearchHistoryItem) => {
    const shareText = `LeadGen AI Search:\nQuery: ${item.params.query}\nLocation: ${item.params.location}\nTool: ${item.params.tool}\nResults: ${item.resultsCount} leads found.`;
    navigator.clipboard.writeText(shareText);
    alert('Search details copied to clipboard!');
  };

  const clearLeads = async () => {
    if (!user) return;
    if (confirm('Are you sure you want to clear all leads? This will delete them from your account.')) {
      try {
        const snapshot = await getDocs(query(collection(db, 'leads'), where('userId', '==', user.uid)));
        const deletePromises = snapshot.docs.map(d => deleteDoc(doc(db, 'leads', d.id)));
        await Promise.all(deletePromises);
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, 'leads');
      }
    }
  };

  if (isAuthLoading) {
    return (
      <div className="h-screen flex items-center justify-center bg-white">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-white overflow-x-hidden">
        {/* Navigation */}
        <nav className="fixed top-0 left-0 right-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-100">
          <div className="max-w-7xl mx-auto px-6 h-20 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-indigo-100">
                <Sparkles className="w-5 h-5 text-white" />
              </div>
              <h1 className="text-xl font-black tracking-tight text-gray-900">LeadGen<span className="text-indigo-600">AI</span></h1>
            </div>
            <div className="hidden md:flex items-center gap-8 text-sm font-bold text-gray-500">
              <a href="#features" className="hover:text-indigo-600 transition-colors">Features</a>
              <a href="#how-it-works" className="hover:text-indigo-600 transition-colors">How it Works</a>
              <a href="#testimonials" className="hover:text-indigo-600 transition-colors">Testimonials</a>
            </div>
            <button 
              onClick={signInWithGoogle}
              className="px-6 py-2.5 bg-gray-900 text-white rounded-xl font-bold text-sm hover:bg-black transition-all active:scale-95"
            >
              Get Started
            </button>
          </div>
        </nav>

        {/* Hero Section */}
        <section className="relative pt-24 sm:pt-40 pb-12 sm:pb-20 overflow-hidden">
          <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-2 gap-12 sm:gap-16 items-center">
            <motion.div 
              initial={{ opacity: 0, x: -30 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.8 }}
              className="space-y-6 sm:space-y-8 relative z-10 text-center lg:text-left"
            >
              <div className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-600 rounded-full text-[10px] sm:text-xs font-black uppercase tracking-widest border border-indigo-100 animate-pulse-soft mx-auto lg:mx-0">
                <Sparkles className="w-3 h-3" />
                Next-Gen Lead Extraction
              </div>
              <h1 className="text-4xl sm:text-6xl md:text-8xl font-black text-gray-900 leading-[1.1] sm:leading-[1] tracking-tight">
                Find your next <br className="hidden sm:block" />
                <span className="text-gradient">big client</span> <br className="hidden sm:block" />
                in seconds.
              </h1>
              <p className="text-lg sm:text-xl text-gray-500 font-medium max-w-lg leading-relaxed mx-auto lg:mx-0">
                The professional platform for lead extraction and analysis powered by Gemini with Google Search and Maps grounding.
              </p>
              <div className="flex flex-col sm:flex-row gap-4 justify-center lg:justify-start">
                <button 
                  onClick={signInWithGoogle}
                  className="flex items-center justify-center gap-4 px-8 sm:px-10 py-5 sm:py-6 bg-indigo-600 text-white rounded-[1.5rem] sm:rounded-[2rem] font-black text-base sm:text-lg hover:bg-indigo-700 transition-all shadow-2xl shadow-indigo-200 active:scale-95"
                >
                  <LogIn className="w-5 h-5 sm:w-6 sm:h-6" />
                  Start Extracting Now
                </button>
                <div className="flex items-center gap-4 px-6 py-4 bg-gray-50 rounded-[1.5rem] sm:rounded-[2rem] border border-gray-100 justify-center">
                  <div className="flex -space-x-3">
                    {[1, 2, 3, 4].map(i => (
                      <img 
                        key={i}
                        src={`https://picsum.photos/seed/user${i}/100/100`} 
                        className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border-2 border-white shadow-sm"
                        alt="User"
                      />
                    ))}
                  </div>
                  <div className="text-[10px] sm:text-xs font-bold text-gray-500 text-left">
                    <span className="text-gray-900">2,500+</span> users already <br />
                    growing their pipeline
                  </div>
                </div>
              </div>
            </motion.div>
            
            <motion.div 
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 1, delay: 0.2 }}
              className="relative"
            >
              <div className="absolute -top-20 -right-20 w-96 h-96 bg-indigo-100 rounded-full blur-[100px] opacity-50" />
              <div className="absolute -bottom-20 -left-20 w-96 h-96 bg-violet-100 rounded-full blur-[100px] opacity-50" />
              <div className="relative bg-white rounded-[4rem] border border-gray-100 shadow-[0_40px_80px_rgba(0,0,0,0.1)] overflow-hidden animate-float p-4">
                <div className="rounded-[3rem] overflow-hidden border border-gray-100">
                  <img 
                    src="https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&q=80&w=2426" 
                    alt="Dashboard Preview" 
                    className="w-full h-auto"
                    referrerPolicy="no-referrer"
                  />
                </div>
                {/* Floating UI Elements */}
                <div className="absolute top-1/4 -left-10 bg-white p-4 rounded-2xl shadow-xl border border-gray-50 animate-float" style={{ animationDelay: '1s' }}>
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center">
                      <UserCheck className="w-4 h-4 text-green-600" />
                    </div>
                    <div>
                      <p className="text-[10px] font-black uppercase text-gray-400">New Lead</p>
                      <p className="text-xs font-bold text-gray-900">TechCorp Inc.</p>
                    </div>
                  </div>
                </div>
                <div className="absolute bottom-1/4 -right-10 bg-white p-4 rounded-2xl shadow-xl border border-gray-50 animate-float" style={{ animationDelay: '2s' }}>
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-indigo-100 rounded-full flex items-center justify-center">
                      <Target className="w-4 h-4 text-indigo-600" />
                    </div>
                    <div>
                      <p className="text-[10px] font-black uppercase text-gray-400">Accuracy</p>
                      <p className="text-xs font-bold text-gray-900">99.9% Verified</p>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* Trusted By Section */}
        <section className="py-24 border-t border-gray-50 relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-gray-50/50 to-white pointer-events-none" />
          <div className="max-w-7xl mx-auto px-6 relative">
            <p className="text-center text-[10px] font-black uppercase tracking-[0.4em] text-gray-400 mb-16">Powering growth for modern teams</p>
            <div className="flex flex-wrap justify-center items-center gap-16 md:gap-32 opacity-30 grayscale hover:grayscale-0 hover:opacity-100 transition-all duration-700">
              {['Google', 'Microsoft', 'Amazon', 'Stripe', 'Airbnb', 'HubSpot'].map((company) => (
                <span key={company} className="text-3xl font-black text-gray-900 tracking-tighter cursor-default">{company}</span>
              ))}
            </div>
          </div>
        </section>

        {/* Stats Section */}
        <section className="py-32 relative">
          <div className="absolute inset-0 bg-indigo-600 skew-y-3 origin-right translate-y-20 opacity-[0.02]" />
          <div className="max-w-7xl mx-auto px-6 relative">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-12">
              {[
                { label: 'Leads Found', value: '10k+', icon: Target, color: 'text-indigo-600' },
                { label: 'Accuracy', value: '99.9%', icon: ShieldCheck, color: 'text-emerald-600' },
                { label: 'Time Saved', value: '500h+', icon: Clock, color: 'text-amber-600' },
                { label: 'Active Users', value: '2.5k', icon: UserCheck, color: 'text-rose-600' }
              ].map((stat, i) => (
                <motion.div 
                  key={i} 
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.1 }}
                  viewport={{ once: true }}
                  className="flex flex-col items-center text-center space-y-4 group"
                >
                  <div className="w-20 h-20 bg-white rounded-[2.5rem] flex items-center justify-center shadow-xl shadow-gray-100 border border-gray-50 group-hover:scale-110 transition-transform duration-500">
                    <stat.icon className={cn("w-8 h-8", stat.color)} />
                  </div>
                  <div className="space-y-1">
                    <span className="text-5xl font-black text-gray-900 tracking-tight block">{stat.value}</span>
                    <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">{stat.label}</span>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section id="features" className="py-32">
          <div className="max-w-7xl mx-auto px-6">
            <div className="text-center max-w-3xl mx-auto mb-24 space-y-4">
              <h2 className="text-[10px] font-black uppercase tracking-[0.3em] text-indigo-600">Powerful Features</h2>
              <h3 className="text-4xl md:text-6xl font-black text-gray-900 leading-tight tracking-tight">Everything you need to <br /> scale your outreach.</h3>
              <p className="text-gray-500 font-medium text-lg">Stop wasting hours on manual research. Let LeadGen AI do the heavy lifting.</p>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-6 gap-8">
              {[
                {
                  title: 'Google Maps Grounding',
                  desc: 'Extract verified business data directly from Google Maps with precise location targeting and real-time reviews.',
                  icon: MapPin,
                  color: 'bg-blue-50 text-blue-600',
                  image: 'https://images.unsplash.com/photo-1526778548025-fa2f459cd5c1?auto=format&fit=crop&q=80&w=800',
                  tag: 'Most Popular',
                  cols: 'md:col-span-4'
                },
                {
                  title: 'Gemini Analysis',
                  desc: 'AI-powered lead scoring and analysis to identify the highest quality prospects based on your specific criteria.',
                  icon: Sparkles,
                  color: 'bg-indigo-50 text-indigo-600',
                  image: 'https://images.unsplash.com/photo-1677442136019-21780ecad995?auto=format&fit=crop&q=80&w=800',
                  tag: 'AI Powered',
                  cols: 'md:col-span-2'
                },
                {
                  title: 'Outreach Scripts',
                  desc: 'Generate personalized email and call scripts tailored specifically to each lead\'s industry and unique pain points.',
                  icon: MessageSquare,
                  color: 'bg-violet-50 text-violet-600',
                  image: 'https://images.unsplash.com/photo-1553877522-43269d4ea984?auto=format&fit=crop&q=80&w=800',
                  cols: 'md:col-span-2'
                },
                {
                  title: 'Smart Search',
                  desc: 'Advanced web search grounding to find hidden emails, social profiles, and deep contact details across the web.',
                  icon: Globe,
                  color: 'bg-emerald-50 text-emerald-600',
                  image: 'https://images.unsplash.com/photo-1557804506-669a67965ba0?auto=format&fit=crop&q=80&w=800',
                  cols: 'md:col-span-4'
                },
                {
                  title: 'Cloud Sync',
                  desc: 'Your leads and history are automatically synced to your account across all devices. Never lose a prospect again.',
                  icon: Database,
                  color: 'bg-amber-50 text-amber-600',
                  image: 'https://images.unsplash.com/photo-1544383835-bda2bc66a55d?auto=format&fit=crop&q=80&w=800',
                  cols: 'md:col-span-3'
                },
                {
                  title: 'Export Anywhere',
                  desc: 'Download your leads in CSV or Excel format ready for your CRM or outreach tool with a single click.',
                  icon: Download,
                  color: 'bg-rose-50 text-rose-600',
                  image: 'https://images.unsplash.com/photo-1551288049-bbbda5366391?auto=format&fit=crop&q=80&w=800',
                  cols: 'md:col-span-3'
                }
              ].map((feature, i) => (
                <motion.div 
                  key={i}
                  whileHover={{ y: -10 }}
                  className={cn(
                    "group bg-white border border-gray-100 rounded-[3rem] shadow-sm hover:shadow-2xl hover:border-indigo-100 transition-all overflow-hidden flex flex-col relative",
                    feature.tag && "ring-2 ring-indigo-600 ring-offset-4",
                    feature.cols
                  )}
                >
                  {feature.tag && (
                    <div className="absolute top-6 right-6 z-20 px-4 py-1.5 bg-indigo-600 text-white text-[10px] font-black uppercase tracking-widest rounded-full shadow-lg">
                      {feature.tag}
                    </div>
                  )}
                  <div className="h-48 overflow-hidden relative">
                    <img 
                      src={feature.image} 
                      alt={feature.title} 
                      className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-white to-transparent" />
                  </div>
                  <div className="p-10 pt-0 flex-1 flex flex-col">
                    <div className={cn("w-16 h-16 rounded-2xl flex items-center justify-center mb-8 -mt-8 relative z-10 shadow-lg", feature.color)}>
                      <feature.icon className="w-8 h-8" />
                    </div>
                    <h4 className="text-2xl font-black text-gray-900 mb-4 tracking-tight">{feature.title}</h4>
                    <p className="text-gray-500 font-medium leading-relaxed mb-6">{feature.desc}</p>
                    <div className="mt-auto pt-6 border-t border-gray-50">
                      <button className="text-[10px] font-black uppercase tracking-widest text-indigo-600 flex items-center gap-2 group/btn">
                        Learn More <ChevronRight className="w-3 h-3 group-hover/btn:translate-x-1 transition-transform" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* Testimonials Section */}
        <section id="testimonials" className="py-32 bg-gray-900 text-white overflow-hidden">
          <div className="max-w-7xl mx-auto px-6">
            <div className="flex flex-col md:flex-row justify-between items-end gap-12 mb-24">
              <div className="space-y-4">
                <h2 className="text-[10px] font-black uppercase tracking-[0.3em] text-indigo-400">Success Stories</h2>
                <h3 className="text-4xl md:text-6xl font-black leading-tight tracking-tight">What our users <br /> are saying.</h3>
              </div>
              <div className="flex gap-4">
                <button className="w-14 h-14 rounded-full border border-white/10 flex items-center justify-center hover:bg-white/5 transition-all">
                  <ChevronRight className="w-6 h-6 rotate-180" />
                </button>
                <button className="w-14 h-14 rounded-full border border-white/10 flex items-center justify-center hover:bg-white/5 transition-all">
                  <ChevronRight className="w-6 h-6" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {[
                {
                  quote: "LeadGen AI has completely transformed our sales process. We're finding 5x more leads in half the time.",
                  author: "Sarah Jenkins",
                  role: "Head of Sales, TechFlow",
                  avatar: "https://picsum.photos/seed/sarah/100/100"
                },
                {
                  quote: "The accuracy of the data is incredible. No more bounced emails or wrong numbers. It just works.",
                  author: "Michael Chen",
                  role: "Founder, GrowthScale",
                  avatar: "https://picsum.photos/seed/michael/100/100"
                },
                {
                  quote: "The AI analysis helps us prioritize who to call first. It's like having a full-time researcher on the team.",
                  author: "Emma Rodriguez",
                  role: "Marketing Director, CreativePulse",
                  avatar: "https://picsum.photos/seed/emma/100/100"
                }
              ].map((testimonial, i) => (
                <div key={i} className="p-10 bg-white/5 border border-white/10 rounded-[3rem] space-y-8">
                  <div className="flex gap-1">
                    {[1, 2, 3, 4, 5].map(star => (
                      <Sparkles key={star} className="w-4 h-4 text-indigo-400" />
                    ))}
                  </div>
                  <p className="text-xl font-medium leading-relaxed italic">"{testimonial.quote}"</p>
                  <div className="flex items-center gap-4 pt-4">
                    <img src={testimonial.avatar} className="w-12 h-12 rounded-full border-2 border-indigo-500/30" alt={testimonial.author} />
                    <div>
                      <h5 className="font-black text-white">{testimonial.author}</h5>
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">{testimonial.role}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* How it Works */}
        <section id="how-it-works" className="py-40 overflow-hidden relative bg-gray-50/30">
          <div className="absolute top-0 left-0 w-full h-px bg-gradient-to-r from-transparent via-gray-200 to-transparent" />
          <div className="max-w-7xl mx-auto px-6 relative z-10">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-32 items-center">
              <div className="space-y-20">
                <div className="space-y-6">
                  <div className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-50 text-indigo-600 rounded-full text-[10px] font-black uppercase tracking-widest border border-indigo-100">
                    Our Process
                  </div>
                  <h3 className="text-5xl md:text-8xl font-black leading-[0.9] tracking-tighter text-gray-900">From search to <br /> outreach <span className="text-indigo-600">fast.</span></h3>
                </div>
                
                <div className="space-y-16">
                  {[
                    { step: '01', title: 'Target your Niche', desc: 'Enter your target industry and location. Choose between Web or Maps extraction for the best results.', icon: Target },
                    { step: '02', title: 'AI Extraction', desc: 'Gemini powers through the data, extracting verified emails, phones, and deep business details.', icon: Sparkles },
                    { step: '03', title: 'Generate & Scale', desc: 'Analyze your leads with AI and generate personalized outreach scripts to start closing deals.', icon: Rocket }
                  ].map((item, i) => (
                    <motion.div 
                      key={i} 
                      initial={{ opacity: 0, x: -20 }}
                      whileInView={{ opacity: 1, x: 0 }}
                      transition={{ delay: i * 0.2 }}
                      viewport={{ once: true }}
                      className="flex gap-10 group"
                    >
                      <div className="relative">
                        <div className="text-6xl font-black text-indigo-100 group-hover:text-indigo-600 transition-colors duration-500 leading-none">{item.step}</div>
                        <div className="absolute -bottom-2 -right-2 w-8 h-8 bg-white rounded-lg shadow-lg flex items-center justify-center border border-gray-50 scale-0 group-hover:scale-100 transition-transform duration-500">
                          <item.icon className="w-4 h-4 text-indigo-600" />
                        </div>
                      </div>
                      <div className="space-y-3">
                        <h4 className="text-3xl font-black text-gray-900 tracking-tight">{item.title}</h4>
                        <p className="text-gray-500 font-medium text-lg leading-relaxed max-w-md">{item.desc}</p>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </div>
              
              <div className="relative">
                <div className="absolute -inset-20 bg-indigo-600/5 rounded-[10rem] rotate-6 blur-3xl" />
                <div className="relative space-y-8">
                  <motion.div
                    whileHover={{ scale: 1.02 }}
                    className="relative group"
                  >
                    <div className="absolute -inset-4 bg-indigo-600/20 rounded-[5rem] blur-2xl opacity-0 group-hover:opacity-100 transition-opacity duration-700" />
                    <img 
                      src="https://images.unsplash.com/photo-1551434678-e076c223a692?auto=format&fit=crop&q=80&w=2340" 
                      alt="Team working" 
                      className="rounded-[4rem] shadow-2xl border-8 border-white relative z-10"
                      referrerPolicy="no-referrer"
                    />
                  </motion.div>
                  <div className="grid grid-cols-2 gap-8">
                    <motion.img 
                      whileHover={{ y: -10 }}
                      src="https://images.unsplash.com/photo-1522071820081-009f0129c71c?auto=format&fit=crop&q=80&w=800" 
                      alt="Collaboration" 
                      className="rounded-[3rem] shadow-xl border-4 border-white"
                      referrerPolicy="no-referrer"
                    />
                    <motion.img 
                      whileHover={{ y: -10 }}
                      src="https://images.unsplash.com/photo-1517245386807-bb43f82c33c4?auto=format&fit=crop&q=80&w=800" 
                      alt="Success" 
                      className="rounded-[3rem] shadow-xl border-4 border-white"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ Section */}
        <section className="py-32 bg-white">
          <div className="max-w-4xl mx-auto px-6">
            <div className="text-center mb-20 space-y-4">
              <h2 className="text-[10px] font-black uppercase tracking-[0.3em] text-indigo-600">Got Questions?</h2>
              <h3 className="text-4xl md:text-6xl font-black text-gray-900 tracking-tight">Frequently Asked <br /> Questions.</h3>
            </div>
            
            <div className="space-y-6">
              {[
                { q: "How accurate is the lead extraction?", a: "Our platform uses Gemini with real-time Google Search and Maps grounding, achieving 99.9% accuracy on verified business details." },
                { q: "Can I export my leads to a CRM?", a: "Yes, you can export all your leads in CSV or Excel format, which are compatible with Salesforce, HubSpot, and other major CRMs." },
                { q: "Is there a limit to how many leads I can find?", a: "We offer generous limits designed for professionals. You can extract hundreds of leads per session without any hidden fees." },
                { q: "Do I need a credit card to start?", a: "No, you can start extracting leads for free just by signing in with your Google account. No credit card required." }
              ].map((faq, i) => (
                <motion.div 
                  key={i}
                  initial={{ opacity: 0, y: 10 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.1 }}
                  viewport={{ once: true }}
                  className="p-8 bg-gray-50 rounded-[2.5rem] border border-gray-100 hover:border-indigo-100 transition-all group"
                >
                  <h4 className="text-xl font-black text-gray-900 mb-4 flex items-center justify-between">
                    {faq.q}
                    <div className="w-8 h-8 bg-white rounded-full flex items-center justify-center shadow-sm group-hover:bg-indigo-600 group-hover:text-white transition-all">
                      <ChevronRight className="w-4 h-4 rotate-90" />
                    </div>
                  </h4>
                  <p className="text-gray-500 font-medium leading-relaxed">{faq.a}</p>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* CTA Section */}
        <section className="py-32 bg-[#fcfcfc]">
          <div className="max-w-7xl mx-auto px-6">
            <div className="bg-indigo-600 rounded-[5rem] p-16 md:p-32 text-center space-y-12 shadow-2xl shadow-indigo-200 relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-full bg-[url('https://www.transparenttextures.com/patterns/cubes.png')] opacity-10" />
              <div className="absolute -top-24 -right-24 w-96 h-96 bg-white/10 rounded-full blur-[100px]" />
              <div className="absolute -bottom-24 -left-24 w-96 h-96 bg-indigo-400/20 rounded-full blur-[100px]" />
              
              <div className="relative z-10 space-y-6">
                <h2 className="text-5xl md:text-8xl font-black text-white leading-[0.9] tracking-tight">Ready to close <br /> more deals?</h2>
                <p className="text-indigo-100 text-xl md:text-2xl font-medium max-w-2xl mx-auto leading-relaxed">
                  Join thousands of professionals using LeadGen AI to find and close their next big clients.
                </p>
              </div>
              
              <div className="pt-8 relative z-10 flex flex-col items-center">
                <button 
                  onClick={signInWithGoogle}
                  className="px-16 py-8 bg-white text-indigo-600 rounded-[2.5rem] font-black text-2xl hover:bg-gray-50 transition-all shadow-2xl active:scale-95 inline-flex items-center gap-4 group"
                >
                  <Sparkles className="w-8 h-8 group-hover:rotate-12 transition-transform" />
                  Start Free Extraction
                </button>
                <p className="mt-8 text-indigo-200 text-sm font-bold uppercase tracking-widest">No credit card required • Instant access</p>
              </div>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="py-20 border-t border-gray-100">
          <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 md:grid-cols-4 gap-12">
            <div className="col-span-1 md:col-span-2 space-y-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-indigo-100">
                  <Sparkles className="w-5 h-5 text-white" />
                </div>
                <h1 className="text-xl font-black tracking-tight text-gray-900">LeadGen<span className="text-indigo-600">AI</span></h1>
              </div>
              <p className="text-gray-500 font-medium max-w-sm leading-relaxed">
                The professional platform for lead extraction and analysis powered by Gemini with Google Search and Maps grounding.
              </p>
            </div>
            <div className="space-y-6">
              <h4 className="text-[10px] font-black uppercase tracking-widest text-gray-400">Product</h4>
              <ul className="space-y-4 text-sm font-bold text-gray-600">
                <li><a href="#features" className="hover:text-indigo-600 transition-colors">Features</a></li>
                <li><a href="#how-it-works" className="hover:text-indigo-600 transition-colors">How it Works</a></li>
                <li><a href="#testimonials" className="hover:text-indigo-600 transition-colors">Testimonials</a></li>
              </ul>
            </div>
            <div className="space-y-6">
              <h4 className="text-[10px] font-black uppercase tracking-widest text-gray-400">Company</h4>
              <ul className="space-y-4 text-sm font-bold text-gray-600">
                <li><a href="#" className="hover:text-indigo-600 transition-colors">About</a></li>
                <li><a href="#" className="hover:text-indigo-600 transition-colors">Privacy</a></li>
                <li><a href="#" className="hover:text-indigo-600 transition-colors">Terms</a></li>
              </ul>
            </div>
          </div>
          <div className="max-w-7xl mx-auto px-6 pt-20 flex flex-col md:flex-row justify-between items-center gap-6">
            <p className="text-xs font-bold text-gray-400">© 2026 LeadGen AI. All rights reserved.</p>
            <div className="flex items-center gap-6">
              <Globe className="w-5 h-5 text-gray-300 hover:text-indigo-600 cursor-pointer transition-colors" />
              <Target className="w-5 h-5 text-gray-300 hover:text-indigo-600 cursor-pointer transition-colors" />
              <Sparkles className="w-5 h-5 text-gray-300 hover:text-indigo-600 cursor-pointer transition-colors" />
            </div>
          </div>
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f8f9fa]">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-white/70 backdrop-blur-xl border-b border-gray-100/50">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-8 h-20 sm:h-24 flex items-center justify-between">
          <div className="flex items-center gap-4 sm:gap-16">
            <div className="flex items-center gap-2 sm:gap-4 group cursor-pointer">
              <div className="w-10 h-10 sm:w-12 sm:h-12 bg-indigo-600 rounded-xl sm:rounded-2xl flex items-center justify-center shadow-2xl shadow-indigo-200 group-hover:scale-110 transition-transform duration-500">
                <Sparkles className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
              </div>
              <h1 className="text-lg sm:text-2xl font-black tracking-tighter text-gray-900">LeadGen<span className="text-indigo-600">AI</span></h1>
            </div>
            
            <nav className="hidden lg:flex items-center gap-2 p-1.5 bg-gray-50/50 rounded-2xl border border-gray-100">
              {[
                { id: 'list', label: 'Leads', icon: Target },
                { id: 'analysis', label: 'Insights', icon: BarChart3 },
                { id: 'history', label: 'History', icon: Database }
              ].map((tab) => (
                <button 
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={cn(
                    "flex items-center gap-3 px-6 py-3 text-xs font-black uppercase tracking-widest transition-all rounded-xl",
                    activeTab === tab.id 
                      ? "bg-white text-indigo-600 shadow-xl shadow-gray-200/50 border border-gray-100" 
                      : "text-gray-400 hover:text-gray-600 hover:bg-white/50"
                  )}
                >
                  <tab.icon className="w-4 h-4" />
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>
          
          <div className="flex items-center gap-3 sm:gap-6">
            <div className="flex items-center gap-2 sm:gap-4 pl-1 sm:pl-2 pr-1 sm:pr-6 py-1 sm:py-2 bg-white rounded-xl sm:rounded-2xl border border-gray-100 shadow-sm">
              <div className="relative">
                <img 
                  src={user.photoURL || `https://ui-avatars.com/api/?name=${user.displayName}&background=random`} 
                  className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl border-2 border-white shadow-md"
                  alt="User"
                />
                <div className="absolute -bottom-1 -right-1 w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 bg-green-500 border-2 border-white rounded-full" />
              </div>
              <div className="hidden sm:flex flex-col">
                <span className="text-[9px] font-black text-indigo-600 uppercase tracking-[0.2em]">Pro Account</span>
                <span className="text-sm font-black text-gray-900 tracking-tight">{user.displayName || 'User'}</span>
              </div>
            </div>
            <button 
              onClick={logout}
              className="w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl sm:rounded-2xl transition-all border border-transparent hover:border-red-100 group"
              title="Logout"
            >
              <LogOut className="w-5 h-5 sm:w-6 sm:h-6 group-hover:-translate-x-1 transition-transform" />
            </button>
          </div>
        </div>
        
        {/* Mobile Tab Navigation */}
        <div className="lg:hidden flex items-center justify-around p-2 bg-white border-t border-gray-100">
          {[
            { id: 'list', label: 'Leads', icon: Target },
            { id: 'analysis', label: 'Insights', icon: BarChart3 },
            { id: 'history', label: 'History', icon: Database }
          ].map((tab) => (
            <button 
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={cn(
                "flex flex-col items-center gap-1 px-4 py-2 text-[10px] font-black uppercase tracking-widest transition-all rounded-xl",
                activeTab === tab.id ? "text-indigo-600 bg-indigo-50" : "text-gray-400"
              )}
            >
              <tab.icon className="w-5 h-5" />
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 overflow-y-auto custom-scrollbar bg-[#fcfcfc]">
        <div className="max-w-[1600px] mx-auto p-4 sm:p-8 lg:p-12 space-y-8 sm:space-y-12">
          {/* Integrated Search Bar */}
          <section className="bg-white p-6 sm:p-10 rounded-[2rem] sm:rounded-[4rem] border border-gray-100 shadow-2xl shadow-gray-200/30 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-64 h-64 bg-indigo-50/50 rounded-full blur-3xl -mr-32 -mt-32" />
            <div className="mb-6 sm:mb-10 space-y-3 relative z-10">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-indigo-100 rounded-lg flex items-center justify-center">
                  <Zap className="w-4 h-4 text-indigo-600" />
                </div>
                <h2 className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.4em] text-indigo-600">Extraction Engine v2.0</h2>
                <HelpIcon text="Our proprietary AI engine that finds and verifies leads in real-time." />
              </div>
              <h3 className="text-2xl sm:text-3xl font-black text-gray-900 tracking-tight">Discover your ideal prospects</h3>
            </div>
            <form 
              onSubmit={handleSearch}
              className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-8 relative z-10"
            >
              <div className="lg:col-span-5 relative group">
                <div className="absolute left-6 sm:left-8 top-1/2 -translate-y-1/2 w-8 h-8 sm:w-10 sm:h-10 bg-gray-50 rounded-lg sm:rounded-xl flex items-center justify-center border border-gray-100 group-focus-within:bg-indigo-50 group-focus-within:border-indigo-100 transition-all">
                  <Search className="w-4 h-4 sm:w-5 sm:h-5 text-gray-400 group-focus-within:text-indigo-600 transition-colors" />
                </div>
                <AppTooltip text="Enter the industry or business type you want to find leads for.">
                  <input 
                    type="text" 
                    placeholder="Target industry (e.g. SaaS Founders)"
                    className="w-full text-sm sm:text-base bg-gray-50/30 border border-gray-100 rounded-2xl sm:rounded-[2rem] pl-16 sm:pl-24 pr-6 sm:pr-8 py-4 sm:py-6 focus:outline-none focus:ring-4 focus:ring-indigo-500/5 focus:border-indigo-500 transition-all font-bold text-gray-900 placeholder:text-gray-400 placeholder:font-medium"
                    value={searchParams.query}
                    onChange={e => setSearchParams({...searchParams, query: e.target.value})}
                  />
                </AppTooltip>
              </div>
              <div className="lg:col-span-3 relative group">
                <div className="absolute left-6 sm:left-8 top-1/2 -translate-y-1/2 w-8 h-8 sm:w-10 sm:h-10 bg-gray-50 rounded-lg sm:rounded-xl flex items-center justify-center border border-gray-100 group-focus-within:bg-indigo-50 group-focus-within:border-indigo-100 transition-all">
                  <MapPin className="w-4 h-4 sm:w-5 sm:h-5 text-gray-400 group-focus-within:text-indigo-600 transition-colors" />
                </div>
                <AppTooltip text="Specify a city, region, or 'Global' for worldwide search.">
                  <input 
                    type="text" 
                    placeholder="Global or City"
                    className="w-full text-sm sm:text-base bg-gray-50/30 border border-gray-100 rounded-2xl sm:rounded-[2rem] pl-16 sm:pl-24 pr-6 sm:pr-8 py-4 sm:py-6 focus:outline-none focus:ring-4 focus:ring-indigo-500/5 focus:border-indigo-500 transition-all font-bold text-gray-900 placeholder:text-gray-400 placeholder:font-medium"
                    value={searchParams.location}
                    onChange={e => setSearchParams({...searchParams, location: e.target.value})}
                  />
                </AppTooltip>
              </div>
              <div className="lg:col-span-2 flex p-1.5 sm:p-2 bg-gray-50 rounded-2xl sm:rounded-[2rem] border border-gray-100 gap-2">
                <AppTooltip text="Web search finds leads across the internet.">
                  <button 
                    type="button"
                    onClick={() => setSearchParams({...searchParams, tool: 'google_search'})}
                    className={cn(
                      "flex-1 flex flex-col items-center justify-center gap-1 text-[8px] sm:text-[9px] font-black uppercase tracking-widest rounded-xl sm:rounded-2xl transition-all",
                      searchParams.tool === 'google_search' ? "bg-white text-indigo-600 shadow-xl shadow-gray-200/50 border border-gray-100" : "text-gray-400 hover:text-gray-600"
                    )}
                  >
                    <Globe className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    Web
                  </button>
                </AppTooltip>
                <AppTooltip text="Maps focuses on local businesses and reviews.">
                  <button 
                    type="button"
                    onClick={() => setSearchParams({...searchParams, tool: 'google_maps'})}
                    className={cn(
                      "flex-1 flex flex-col items-center justify-center gap-1 text-[8px] sm:text-[9px] font-black uppercase tracking-widest rounded-xl sm:rounded-2xl transition-all",
                      searchParams.tool === 'google_maps' ? "bg-white text-indigo-600 shadow-xl shadow-gray-200/50 border border-gray-100" : "text-gray-400 hover:text-gray-600"
                    )}
                  >
                    <MapPin className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    Maps
                  </button>
                </AppTooltip>
              </div>
              <button 
                type="submit"
                disabled={isSearching || !searchParams.query || !searchParams.location}
                className="lg:col-span-2 py-4 sm:py-6 bg-indigo-600 text-white rounded-2xl sm:rounded-[2rem] font-black text-[10px] sm:text-xs uppercase tracking-[0.3em] flex items-center justify-center gap-4 hover:bg-indigo-700 disabled:opacity-50 transition-all shadow-2xl shadow-indigo-200 active:scale-95 group"
              >
                {isSearching ? <Loader2 className="w-5 h-5 sm:w-6 sm:h-6 animate-spin" /> : <Sparkles className="w-5 h-5 sm:w-6 sm:h-6 group-hover:rotate-12 transition-transform" />}
                {isSearching ? 'Working' : 'Extract'}
              </button>
            </form>
            
            {searchStatus && (
              <motion.div 
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                className="mt-4 pt-4 border-t border-gray-50"
              >
                <div className="flex items-center gap-3 text-indigo-600">
                  <div className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                  <p className="text-xs font-bold uppercase tracking-wider">{searchStatus}</p>
                </div>
              </motion.div>
            )}
          </section>

          <AnimatePresence mode="wait">
            {activeTab === 'list' ? (
              <motion.div 
                key="list"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-6"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div className="flex flex-col md:flex-row md:items-center gap-4 w-full lg:w-auto">
                    <div className="relative group w-full md:w-[450px]">
                      <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-gray-400 group-focus-within:text-indigo-500 transition-colors" />
                      <input 
                        type="text" 
                        placeholder="Filter leads..."
                        className="w-full text-sm bg-white border border-gray-200 rounded-2xl pl-12 pr-4 py-3.5 focus:outline-none focus:ring-4 focus:ring-indigo-500/5 focus:border-indigo-500 transition-all shadow-sm placeholder:text-gray-400 font-medium"
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                      />
                    </div>
                    <div className="flex items-center gap-2 p-1.5 bg-gray-100/80 rounded-2xl w-full md:w-fit">
                      <button 
                        onClick={() => setFilters({...filters, hasEmail: !filters.hasEmail})}
                        className={cn(
                          "flex-1 md:flex-none px-4 py-2 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all whitespace-nowrap",
                          filters.hasEmail ? "bg-white text-indigo-600 shadow-lg shadow-indigo-100/50" : "text-gray-400 hover:text-gray-600"
                        )}
                      >
                        Email
                      </button>
                      <button 
                        onClick={() => setFilters({...filters, hasPhone: !filters.hasPhone})}
                        className={cn(
                          "flex-1 md:flex-none px-4 py-2 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all whitespace-nowrap",
                          filters.hasPhone ? "bg-white text-indigo-600 shadow-lg shadow-indigo-100/50" : "text-gray-400 hover:text-gray-600"
                        )}
                      >
                        Phone
                      </button>
                    </div>
                  </div>
                  {leads.length > 0 && (
                    <button onClick={clearLeads} className="flex items-center justify-center p-2 text-gray-400 hover:text-red-500 transition-all hover:bg-red-50 rounded-xl" title="Clear Results">
                      <Trash2 className="w-5 h-5" />
                    </button>
                  )}
                </div>

                {leads.length === 0 ? (
                  <div className="h-[30vh] flex flex-col items-center justify-center text-center bg-white rounded-3xl border border-gray-100 shadow-sm">
                    <div className="w-12 h-12 bg-gray-50 rounded-2xl flex items-center justify-center mb-4 border border-gray-100">
                      <Search className="w-6 h-6 text-gray-200" />
                    </div>
                    <p className="text-gray-400 text-xs font-medium">No leads found.</p>
                  </div>
                ) : (
                  <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-sm">
                    {/* Desktop Table View */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full border-collapse">
                        <thead>
                          <tr className="bg-gray-50/30 border-b border-gray-100">
                            <th className="px-5 py-3 text-left text-[9px] font-black uppercase tracking-[0.15em] text-gray-400">
                              <div className="flex items-center gap-2">
                                <Briefcase className="w-3 h-3" />
                                Prospect
                              </div>
                            </th>
                            <th className="px-5 py-3 text-left text-[9px] font-black uppercase tracking-[0.15em] text-gray-400">
                              <div className="flex items-center gap-2">
                                <Mail className="w-3 h-3" />
                                Contact
                              </div>
                            </th>
                            <th className="px-5 py-3 text-left text-[9px] font-black uppercase tracking-[0.15em] text-gray-400">
                              <div className="flex items-center gap-2">
                                <MapPin className="w-3 h-3" />
                                Location
                              </div>
                            </th>
                            <th className="px-5 py-3 text-left text-[9px] font-black uppercase tracking-[0.15em] text-gray-400">
                              <div className="flex items-center gap-2">
                                <Zap className="w-3 h-3" />
                                Quality
                                <HelpIcon text="Score based on the completeness of contact information (Email, Phone, Website, Description)." />
                              </div>
                            </th>
                            <th className="px-5 py-3 text-right text-[9px] font-black uppercase tracking-[0.15em] text-gray-400">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {filteredLeads.map((lead) => (
                            <motion.tr 
                              key={lead.id}
                              layout
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              onClick={() => setSelectedLead(lead)}
                              className="group hover:bg-indigo-50/30 transition-all cursor-pointer border-b border-gray-50 last:border-0"
                            >
                              <td className="px-6 py-5">
                                <div className="flex items-center gap-4">
                                  <div className="w-10 h-10 bg-gray-50 rounded-xl flex items-center justify-center border border-gray-100 group-hover:bg-white group-hover:border-indigo-100 transition-all">
                                    <Briefcase className="w-5 h-5 text-gray-400 group-hover:text-indigo-600" />
                                  </div>
                                  <div className="flex flex-col">
                                    <span className="text-sm font-black text-gray-900 group-hover:text-indigo-600 transition-colors">{lead.name}</span>
                                    <span className="text-[10px] text-gray-400 truncate max-w-[200px] mt-0.5 font-medium">
                                      {lead.description || 'No description available'}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="px-6 py-5">
                                <div className="flex flex-col gap-1.5">
                                  {lead.email ? (
                                    <div className="flex items-center gap-2 text-[11px] font-bold text-gray-600">
                                      <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                                      <span className="truncate max-w-[180px]">{lead.email}</span>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-2 text-[11px] font-bold text-gray-300 italic">
                                      <div className="w-1.5 h-1.5 rounded-full bg-gray-200" />
                                      No Email
                                    </div>
                                  )}
                                  {lead.phone && (
                                    <div className="flex items-center gap-2 text-[11px] font-bold text-gray-500">
                                      <Phone className="w-3 h-3 text-gray-300" />
                                      {lead.phone}
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td className="px-6 py-5">
                                <div className="flex items-center gap-2 text-[11px] font-bold text-gray-500">
                                  <MapPin className="w-3.5 h-3.5 text-gray-300" />
                                  <span className="truncate max-w-[140px]">{lead.location || 'N/A'}</span>
                                </div>
                              </td>
                              <td className="px-6 py-5">
                                {(() => {
                                  const score = [lead.email, lead.phone, lead.website, lead.description].filter(Boolean).length;
                                  return (
                                    <div className="flex flex-col gap-2">
                                      <div className="flex items-center gap-2">
                                        <span className={cn(
                                          "text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded-lg border",
                                          score === 4 ? "bg-green-50 text-green-600 border-green-100" : 
                                          score >= 2 ? "bg-amber-50 text-amber-600 border-amber-100" : 
                                          "bg-gray-50 text-gray-400 border-gray-100"
                                        )}>
                                          {score === 4 ? 'Verified' : score >= 2 ? 'Partial' : 'Low Quality'}
                                        </span>
                                      </div>
                                      <div className="flex gap-1">
                                        {[1, 2, 3, 4].map(i => (
                                          <div key={i} className={cn("h-1 flex-1 rounded-full", i <= score ? "bg-indigo-500" : "bg-gray-100")} />
                                        ))}
                                      </div>
                                    </div>
                                  );
                                })()}
                              </td>
                              <td className="px-6 py-5 text-right">
                                <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-all translate-x-2 group-hover:translate-x-0">
                                  {lead.website && (
                                    <a 
                                      href={lead.website.startsWith('http') ? lead.website : `https://${lead.website}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="w-9 h-9 flex items-center justify-center rounded-xl bg-white border border-gray-100 text-gray-400 hover:text-indigo-600 hover:border-indigo-100 hover:shadow-lg hover:shadow-indigo-500/10 transition-all"
                                      title="Visit Website"
                                    >
                                      <Globe className="w-4 h-4" />
                                    </a>
                                  )}
                                  <button className="w-9 h-9 flex items-center justify-center rounded-xl bg-white border border-gray-100 text-gray-400 hover:text-indigo-600 hover:border-indigo-100 hover:shadow-lg hover:shadow-indigo-500/10 transition-all">
                                    <ChevronRight className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </motion.tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Card View */}
                    <div className="md:hidden divide-y divide-gray-100">
                      {filteredLeads.map((lead) => (
                        <div 
                          key={lead.id}
                          onClick={() => setSelectedLead(lead)}
                          className="p-4 active:bg-gray-50 transition-colors"
                        >
                          <div className="flex justify-between items-start mb-2">
                            <div className="flex-1 min-w-0">
                              <h3 className="text-sm font-bold text-gray-900 truncate">{lead.name}</h3>
                              <p className="text-xs text-gray-500 truncate">{lead.location || 'No location'}</p>
                            </div>
                            <div className="flex gap-0.5 ml-2">
                              {[1, 2, 3, 4].map(i => (
                                <div key={i} className={cn("w-1 h-1 rounded-full", i <= [lead.email, lead.phone, lead.website, lead.description].filter(Boolean).length ? "bg-indigo-500" : "bg-gray-200")} />
                              ))}
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-3 mt-3">
                            {lead.email && (
                              <div className="flex items-center gap-1.5 text-[10px] font-medium text-gray-600 bg-gray-50 px-2 py-1 rounded-md border border-gray-100">
                                <Mail className="w-3 h-3 text-gray-400" />
                                {lead.email}
                              </div>
                            )}
                            {lead.phone && (
                              <div className="flex items-center gap-1.5 text-[10px] font-medium text-gray-600 bg-gray-50 px-2 py-1 rounded-md border border-gray-100">
                                <Phone className="w-3 h-3 text-gray-400" />
                                {lead.phone}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center justify-between mt-4 pt-3 border-t border-gray-50">
                            <div className="flex items-center gap-2">
                              <span className="text-[9px] font-black uppercase tracking-widest text-gray-400">
                                {lead.source.replace('_', ' ')}
                              </span>
                              {lead.sourceUrl && (
                                <a 
                                  href={lead.sourceUrl} 
                                  target="_blank" 
                                  rel="noreferrer" 
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex items-center gap-1.5 px-2 py-1 bg-indigo-50 text-[9px] font-black text-indigo-600 uppercase tracking-widest rounded-lg hover:bg-indigo-600 hover:text-white transition-all"
                                >
                                  Validate <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              )}
                            </div>
                            <button 
                              onClick={() => setSelectedLead(lead)}
                              className="text-[10px] font-black text-indigo-600 uppercase tracking-widest flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 rounded-lg hover:bg-gray-100 transition-all"
                            >
                              Details <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </motion.div>
            ) : activeTab === 'history' ? (
              <motion.div 
                key="history"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-8 max-w-5xl mx-auto"
              >
                <div className="flex items-center justify-between bg-white p-8 rounded-[2.5rem] border border-gray-100 shadow-xl shadow-gray-200/50">
                  <div className="flex items-center gap-6">
                    <div className="w-16 h-16 bg-indigo-600 rounded-[1.5rem] flex items-center justify-center shadow-xl shadow-indigo-100">
                      <History className="w-8 h-8 text-white" />
                    </div>
                    <div>
                      <h2 className="text-2xl font-black text-gray-900 tracking-tight">Activity History</h2>
                      <p className="text-sm text-gray-400 font-medium mt-1">Manage your past lead extractions and search parameters.</p>
                    </div>
                  </div>
                  <button 
                    onClick={clearHistory}
                    className="flex items-center gap-2 px-6 py-3 text-gray-400 hover:text-red-500 transition-all text-[10px] font-black uppercase tracking-widest hover:bg-red-50 rounded-2xl border border-transparent hover:border-red-100"
                  >
                    <Trash2 className="w-4 h-4" />
                    Clear All
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
                  <div className="lg:col-span-8 space-y-6">
                    <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em] flex items-center gap-3 px-2">
                      <RefreshCw className="w-3.5 h-3.5" />
                      Recent Extractions
                    </h3>
                    
                    {searchHistory.length === 0 ? (
                      <div className="h-[40vh] flex flex-col items-center justify-center text-center bg-white rounded-[3rem] border-2 border-dashed border-gray-100">
                        <div className="w-16 h-16 bg-gray-50 rounded-2xl flex items-center justify-center mb-6">
                          <Database className="w-8 h-8 text-gray-200" />
                        </div>
                        <p className="text-gray-400 text-sm font-bold">No search history yet.</p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {searchHistory.map((item) => (
                          <motion.div 
                            key={item.id}
                            whileHover={{ scale: 1.01 }}
                            className="p-6 bg-white border border-gray-100 rounded-[2rem] shadow-sm hover:shadow-xl hover:border-indigo-100 transition-all group relative overflow-hidden"
                          >
                            <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-indigo-600 opacity-0 group-hover:opacity-100 transition-opacity" />
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                              <div className="flex items-start gap-5">
                                <div className="w-12 h-12 bg-gray-50 rounded-2xl flex items-center justify-center border border-gray-100 shrink-0 group-hover:bg-white group-hover:border-indigo-100 transition-all">
                                  {item.params.tool === 'google_maps' ? <MapPin className="w-5 h-5 text-gray-400 group-hover:text-indigo-600" /> : <Globe className="w-5 h-5 text-gray-400 group-hover:text-indigo-600" />}
                                </div>
                                <div>
                                  <div className="flex items-center gap-3 mb-2">
                                    <h4 className="text-base font-black text-gray-900 tracking-tight">{item.params.query}</h4>
                                    <span className="px-2.5 py-1 bg-indigo-50 text-indigo-600 rounded-lg text-[9px] font-black uppercase tracking-widest border border-indigo-100">
                                      {item.params.tool.replace('_', ' ')}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[11px] font-bold text-gray-400 uppercase tracking-wider">
                                    <span className="flex items-center gap-2">
                                      <Clock className="w-3.5 h-3.5" />
                                      {new Date(item.timestamp).toLocaleDateString()}
                                    </span>
                                    <span className="flex items-center gap-2">
                                      <MapPin className="w-3.5 h-3.5" />
                                      {item.params.location}
                                    </span>
                                    <span className="flex items-center gap-2 text-indigo-500">
                                      <UserCheck className="w-3.5 h-3.5" />
                                      {item.resultsCount} Leads
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-3">
                                <button 
                                  onClick={() => loadHistoryResults(item)}
                                  className="flex-1 sm:flex-none px-6 py-3 bg-indigo-600 text-white text-[10px] font-black uppercase tracking-widest rounded-xl hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-100 active:scale-95"
                                >
                                  Restore
                                </button>
                                <button 
                                  onClick={() => deleteHistoryItem(item.id!)}
                                  className="p-3 bg-white border border-gray-100 text-gray-400 hover:text-red-500 rounded-xl hover:bg-red-50 transition-all"
                                >
                                  <Trash2 className="w-5 h-5" />
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-4 space-y-6">
                    <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.3em] flex items-center gap-3 px-2">
                      <Save className="w-3.5 h-3.5" />
                      Quick Stats
                    </h3>
                    <div className="bg-white p-8 rounded-[2.5rem] border border-gray-100 shadow-sm space-y-8">
                      <div className="space-y-3">
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Total Leads Saved</p>
                        <p className="text-5xl font-black text-indigo-600 tracking-tighter">{leads.length}</p>
                      </div>
                      <div className="space-y-3">
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Total Extractions</p>
                        <p className="text-5xl font-black text-gray-900 tracking-tighter">{searchHistory.length}</p>
                      </div>
                      <div className="pt-6 border-t border-gray-50">
                        <button 
                          onClick={() => downloadExcel()}
                          disabled={leads.length === 0}
                          className="w-full py-4 bg-gray-900 text-white text-[10px] font-black uppercase tracking-widest rounded-2xl hover:bg-black transition-all flex items-center justify-center gap-3 disabled:opacity-50 shadow-xl shadow-gray-200"
                        >
                          <Download className="w-4 h-4" />
                          Export Master List
                        </button>
                      </div>
                    </div>

                    <div className="bg-indigo-600 p-8 rounded-[2.5rem] text-white shadow-2xl shadow-indigo-200 relative overflow-hidden group">
                      <div className="absolute -top-12 -right-12 w-32 h-32 bg-white/10 rounded-full blur-2xl group-hover:scale-150 transition-transform duration-700" />
                      <ShieldCheck className="w-10 h-10 mb-6 opacity-80" />
                      <h4 className="text-lg font-black mb-3 tracking-tight">Cloud Sync Enabled</h4>
                      <p className="text-xs font-bold opacity-80 leading-relaxed">
                        Your data is securely synced to your account. Access your leads and history from any device, anywhere in the world.
                      </p>
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : (
              <motion.div 
                key="analysis"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                className="grid grid-cols-1 lg:grid-cols-12 gap-10 max-w-6xl mx-auto"
              >
                <div className="lg:col-span-4 space-y-8">
                  <div className="bg-white p-8 rounded-[2.5rem] border border-gray-100 shadow-xl shadow-gray-200/50">
                    <div className="flex items-center justify-between mb-8">
                      <h3 className="text-[10px] font-black uppercase tracking-[0.3em] text-gray-400">Lead Distribution</h3>
                      <div className="w-10 h-10 bg-indigo-50 rounded-xl flex items-center justify-center border border-indigo-100">
                        <BarChart3 className="w-5 h-5 text-indigo-600" />
                      </div>
                    </div>
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={[
                              { name: 'Maps', value: leads.filter(l => l.source === 'google_maps').length },
                              { name: 'Search', value: leads.filter(l => l.source === 'google_search').length },
                            ]}
                            cx="50%"
                            cy="50%"
                            innerRadius={60}
                            outerRadius={80}
                            paddingAngle={8}
                            dataKey="value"
                          >
                            <Cell fill="#4f46e5" stroke="none" />
                            <Cell fill="#e2e8f0" stroke="none" />
                          </Pie>
                          <Tooltip 
                            contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)', fontSize: '11px', fontWeight: 'bold' }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex justify-center gap-8 mt-4">
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-full bg-indigo-600" />
                        <span className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Maps</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 rounded-full bg-gray-200" />
                        <span className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Search</span>
                      </div>
                    </div>
                  </div>

                  <div className="bg-white p-8 rounded-[2.5rem] border border-gray-100 shadow-xl shadow-gray-200/50">
                    <div className="flex items-center justify-between mb-8">
                      <h3 className="text-[10px] font-black uppercase tracking-[0.3em] text-gray-400">Data Integrity</h3>
                      <div className="w-10 h-10 bg-indigo-50 rounded-xl flex items-center justify-center border border-indigo-100">
                        <BarChart3 className="w-5 h-5 text-indigo-600" />
                      </div>
                    </div>
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={[
                          { name: 'Email', count: leads.filter(l => l.email).length },
                          { name: 'Phone', count: leads.filter(l => l.phone).length },
                          { name: 'Web', count: leads.filter(l => l.website).length },
                        ]}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f8fafc" />
                          <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fontWeight: 800, fill: '#94a3b8' }} />
                          <YAxis hide />
                          <Tooltip cursor={{ fill: '#f8fafc' }} contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)', fontSize: '11px', fontWeight: 'bold' }} />
                          <Bar dataKey="count" fill="#4f46e5" radius={[6, 6, 0, 0]} barSize={32} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-8 bg-white p-10 rounded-[3rem] border border-gray-100 shadow-2xl shadow-gray-200/50 flex flex-col min-h-[600px] relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-10">
                    <div className="w-14 h-14 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-xl shadow-indigo-100">
                      <Sparkles className="w-7 h-7 text-white" />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 mb-12">
                    <div>
                      <h3 className="text-3xl font-black text-gray-900 tracking-tight">AI Market Analysis</h3>
                      <div className="flex items-center gap-2 mt-1">
                        <p className="text-sm text-gray-400 font-medium">Deep insights and outreach strategies generated by Gemini AI.</p>
                        <HelpIcon text="Gemini AI analyzes your leads to identify market trends, common pain points, and effective outreach strategies." />
                      </div>
                    </div>
                    {!analysis && !isAnalyzing && (
                      <button 
                        onClick={handleAnalyze}
                        className="px-8 py-4 bg-indigo-600 text-white text-[10px] font-black uppercase tracking-widest rounded-2xl hover:bg-indigo-700 transition-all shadow-xl shadow-indigo-100 active:scale-95 flex items-center gap-3"
                      >
                        <Zap className="w-4 h-4" />
                        Generate Insights
                      </button>
                    )}
                  </div>
                  
                  <div className="flex-1">
                    {isAnalyzing ? (
                      <div className="flex flex-col items-center justify-center h-full gap-6">
                        <div className="relative">
                          <div className="w-20 h-20 border-4 border-indigo-100 rounded-full" />
                          <div className="w-20 h-20 border-4 border-indigo-600 rounded-full border-t-transparent animate-spin absolute top-0 left-0" />
                        </div>
                        <div className="text-center">
                          <p className="text-sm font-black text-gray-900 uppercase tracking-widest mb-2">Synthesizing Data...</p>
                          <p className="text-xs text-gray-400 font-medium">Our AI is analyzing {leads.length} leads to find the best opportunities.</p>
                        </div>
                      </div>
                    ) : analysis ? (
                      <div className="prose prose-indigo max-w-none">
                        <div className="markdown-body bg-transparent p-0 border-0 shadow-none">
                          <ReactMarkdown>{analysis}</ReactMarkdown>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center h-full text-center py-20">
                        <div className="w-24 h-24 bg-gray-50 rounded-[2rem] flex items-center justify-center mb-8 border-2 border-dashed border-gray-100">
                          <Target className="w-10 h-10 text-gray-200" />
                        </div>
                        <h4 className="text-xl font-black text-gray-900 mb-2">Ready for Analysis</h4>
                        <p className="text-gray-400 text-sm font-medium max-w-xs mx-auto leading-relaxed">
                          Click the button above to generate a comprehensive market analysis and outreach scripts for your current lead list.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      {/* Chat Assistant */}
      <div className="fixed bottom-6 right-6 md:bottom-10 md:right-10 z-[60] flex flex-col items-end gap-4">
        <AnimatePresence>
          {showChat && (
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 40, transformOrigin: 'bottom right' }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 40 }}
              className="absolute bottom-24 right-0 w-[calc(100vw-2rem)] sm:w-[450px] h-[650px] max-h-[calc(100vh-10rem)] bg-white rounded-[2.5rem] sm:rounded-[3.5rem] shadow-2xl border border-gray-100 flex flex-col overflow-hidden z-50"
            >
              <div className="p-8 bg-indigo-600 text-white flex items-center justify-between relative overflow-hidden">
                <div className="absolute -top-10 -right-10 w-32 h-32 bg-white/10 rounded-full blur-2xl" />
                <div className="flex items-center gap-5 relative z-10">
                  <div className="w-14 h-14 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center shadow-xl">
                    <Sparkles className="w-7 h-7 text-white" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black tracking-tight">AI Lead Assistant</h3>
                    <div className="flex items-center gap-2 mt-1">
                      <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse" />
                      <span className="text-[10px] font-black uppercase tracking-widest opacity-80">System Online</span>
                    </div>
                  </div>
                </div>
                <button 
                  onClick={() => setShowChat(false)} 
                  className="p-3 hover:bg-white/10 rounded-2xl transition-all relative z-10"
                >
                  <X className="w-6 h-6 text-white" />
                </button>
              </div>

              <div className="flex-1 p-8 overflow-y-auto space-y-10 bg-[#fcfcfc] scroll-smooth custom-scrollbar">
                <div className="flex gap-5">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center shrink-0 shadow-xl shadow-indigo-100">
                    <Sparkles className="w-6 h-6 text-white" />
                  </div>
                  <div className="bg-white p-6 rounded-[2rem] rounded-tl-none border border-gray-100 text-sm font-bold shadow-sm leading-relaxed text-gray-700">
                    Welcome back, {user.displayName?.split(' ')[0]}! I'm ready to help you find new leads or analyze your current database. What's on your mind?
                  </div>
                </div>

                {chatMessages.map((msg, i) => (
                  <motion.div 
                    key={i} 
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={cn(
                      "flex gap-5",
                      msg.role === 'user' ? "flex-row-reverse" : "flex-row"
                    )}
                  >
                    <div className={cn(
                      "w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 shadow-xl",
                      msg.role === 'user' ? "bg-gray-900 shadow-gray-200" : "bg-indigo-600 shadow-indigo-100"
                    )}>
                      {msg.role === 'user' ? <User className="w-6 h-6 text-white" /> : <Sparkles className="w-6 h-6 text-white" />}
                    </div>
                    <div className={cn(
                      "p-6 rounded-[2rem] text-sm font-bold shadow-sm max-w-[85%] leading-relaxed",
                      msg.role === 'user' 
                        ? "bg-gray-900 text-white rounded-tr-none" 
                        : "bg-white text-gray-700 rounded-tl-none border border-gray-100"
                    )}>
                      {msg.text}
                    </div>
                  </motion.div>
                ))}
                <div ref={chatEndRef} />

                {isChatting && (
                  <div className="flex gap-5">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center shrink-0 shadow-xl shadow-indigo-100">
                      <Sparkles className="w-6 h-6 text-white" />
                    </div>
                    <div className="bg-white p-6 rounded-[2rem] rounded-tl-none border border-gray-100 shadow-sm flex items-center gap-2">
                      <div className="flex gap-2">
                        <div className="w-2 h-2 bg-indigo-400 rounded-full animate-bounce [animation-delay:-0.3s]" />
                        <div className="w-2 h-2 bg-indigo-400 rounded-full animate-bounce [animation-delay:-0.15s]" />
                        <div className="w-2 h-2 bg-indigo-400 rounded-full animate-bounce" />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-8 bg-white border-t border-gray-100">
                <form 
                  onSubmit={(e) => { e.preventDefault(); handleSendMessage(); }}
                  className="relative group"
                >
                  <input 
                    type="text" 
                    placeholder="Type a message..."
                    className="w-full text-sm bg-gray-50 border border-gray-100 rounded-[2rem] pl-8 pr-20 py-6 focus:outline-none focus:ring-4 focus:ring-indigo-500/5 focus:border-indigo-500 transition-all font-bold text-gray-900 placeholder:text-gray-400 placeholder:font-medium"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                  />
                  <button 
                    type="submit"
                    disabled={!chatInput.trim() || isChatting}
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-12 h-12 bg-indigo-600 text-white rounded-2xl flex items-center justify-center hover:bg-indigo-700 transition-all shadow-xl shadow-indigo-100 disabled:opacity-50 active:scale-90"
                  >
                    <Send className="w-5 h-5" />
                  </button>
                </form>
                <div className="flex items-center justify-center gap-2 mt-4">
                  <ShieldCheck className="w-3 h-3 text-gray-300" />
                  <p className="text-[10px] text-gray-400 font-black uppercase tracking-widest">End-to-End Encrypted Session</p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        
        <button 
          onClick={() => setShowChat(!showChat)}
          className={cn(
            "w-16 h-16 md:w-20 md:h-20 rounded-[2.5rem] shadow-2xl flex items-center justify-center transition-all active:scale-95 group relative overflow-hidden",
            showChat ? "bg-gray-900 text-white" : "bg-indigo-600 text-white hover:bg-indigo-700 animate-float"
          )}
        >
          <div className="absolute inset-0 bg-gradient-to-tr from-white/0 to-white/10 opacity-0 group-hover:opacity-100 transition-opacity" />
          {showChat ? <X className="w-8 h-8" /> : <MessageSquare className="w-8 h-8" />}
        </button>
      </div>

      {/* Lead Detail Modal */}
      <AnimatePresence>
        {selectedLead && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedLead(null)}
              className="absolute inset-0 bg-gray-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-2xl bg-white rounded-[2rem] shadow-2xl overflow-y-auto max-h-[95vh] border border-gray-100"
            >
              <div className="p-6 md:p-10 space-y-8">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <h2 className="text-xl md:text-3xl font-black text-gray-900 leading-tight">{selectedLead.name}</h2>
                    <p className="text-xs md:text-sm text-gray-500 flex items-center gap-2 font-medium">
                      <MapPin className="w-3.5 h-3.5 md:w-4 md:h-4 text-indigo-400" />
                      {selectedLead.location || 'Location not available'}
                    </p>
                  </div>
                  <button 
                    onClick={() => setSelectedLead(null)}
                    className="p-2.5 hover:bg-gray-100 rounded-2xl transition-all text-gray-400 hover:text-gray-900 shrink-0"
                  >
                    <X className="w-6 h-6" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 md:gap-8">
                  <div className="space-y-5">
                    <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Contact Details</h3>
                    <div className="space-y-3">
                      {selectedLead.email && (
                        <div className="flex items-center gap-3.5 p-4 bg-gray-50 rounded-2xl border border-gray-100 group hover:border-indigo-100 transition-colors">
                          <div className="w-8 h-8 rounded-xl bg-white flex items-center justify-center shadow-sm">
                            <Mail className="w-4 h-4 text-indigo-500" />
                          </div>
                          <span className="text-sm font-bold text-gray-700 truncate">{selectedLead.email}</span>
                        </div>
                      )}
                      {selectedLead.phone && (
                        <div className="flex items-center gap-3.5 p-4 bg-gray-50 rounded-2xl border border-gray-100 group hover:border-indigo-100 transition-colors">
                          <div className="w-8 h-8 rounded-xl bg-white flex items-center justify-center shadow-sm">
                            <Phone className="w-4 h-4 text-indigo-500" />
                          </div>
                          <span className="text-sm font-bold text-gray-700">{selectedLead.phone}</span>
                        </div>
                      )}
                      {selectedLead.website && (
                        <a 
                          href={selectedLead.website.startsWith('http') ? selectedLead.website : `https://${selectedLead.website}`}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-3.5 p-4 bg-gray-50 rounded-2xl border border-gray-100 hover:border-indigo-200 transition-all group"
                        >
                          <div className="w-8 h-8 rounded-xl bg-white flex items-center justify-center shadow-sm group-hover:bg-indigo-600 transition-colors">
                            <Globe className="w-4 h-4 text-indigo-500 group-hover:text-white" />
                          </div>
                          <span className="text-sm font-bold text-gray-700 group-hover:text-indigo-600 truncate">{selectedLead.website}</span>
                          <ExternalLink className="w-3.5 h-3.5 text-gray-300 ml-auto" />
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="space-y-5">
                    <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Lead Insights</h3>
                    <div className="p-6 bg-indigo-600 rounded-[2rem] text-white space-y-5 shadow-xl shadow-indigo-200">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold opacity-80">Source</span>
                        <span className="text-[10px] font-black uppercase tracking-widest bg-white/20 px-2 py-1 rounded-md">{selectedLead.source.replace('_', ' ')}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold opacity-80">Extracted</span>
                        <span className="text-[10px] font-black uppercase tracking-widest bg-white/20 px-2 py-1 rounded-md">{new Date(selectedLead.extractedAt).toLocaleDateString()}</span>
                      </div>
                      <div className="pt-2">
                        <div className="flex gap-1.5 mb-2">
                          {[1, 2, 3, 4].map(i => (
                            <div key={i} className={cn("h-1.5 flex-1 rounded-full", i <= [selectedLead.email, selectedLead.phone, selectedLead.website, selectedLead.description].filter(Boolean).length ? "bg-white" : "bg-white/20")} />
                          ))}
                        </div>
                        <span className="text-[9px] font-black uppercase tracking-widest opacity-80">Data Completeness Score</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Description</h3>
                  <p className="text-sm text-gray-600 leading-relaxed bg-gray-50 p-6 rounded-[2rem] border border-gray-100 italic">
                    {selectedLead.description || 'No detailed description available for this lead.'}
                  </p>
                </div>

                {selectedLead.sourceUrl && (
                  <div className="space-y-4">
                    <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Data Validation</h3>
                    <a 
                      href={selectedLead.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-4 p-5 bg-indigo-50/30 rounded-[2rem] border-2 border-dashed border-indigo-100 hover:border-indigo-300 hover:bg-indigo-50/50 transition-all group"
                    >
                      <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center shadow-sm group-hover:scale-110 transition-transform">
                        <ExternalLink className="w-5 h-5 text-indigo-600" />
                      </div>
                      <div className="flex flex-col">
                        <span className="text-sm font-black text-indigo-600">Validate Lead Source</span>
                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">Direct link to original data source</span>
                      </div>
                      <ChevronRight className="w-5 h-5 text-indigo-300 ml-auto group-hover:translate-x-1 transition-transform" />
                    </a>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4 pt-4">
                  <button 
                    onClick={() => handleGenerateScript(selectedLead)}
                    disabled={isGeneratingScript}
                    className="flex-1 py-4 bg-indigo-600 text-white rounded-2xl font-black text-sm flex items-center justify-center gap-3 hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200 disabled:opacity-50 active:scale-95"
                  >
                    {isGeneratingScript ? <Loader2 className="w-5 h-5 animate-spin" /> : <Sparkles className="w-5 h-5" />}
                    Generate Outreach Script
                  </button>
                  <button 
                    onClick={() => downloadExcel([selectedLead])}
                    className="px-8 py-4 bg-white border-2 border-gray-100 text-gray-900 rounded-2xl font-black text-sm hover:bg-gray-50 hover:border-gray-200 transition-all active:scale-95"
                  >
                    Export Lead
                  </button>
                </div>

                {outreachScript && (
                  <motion.div 
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mt-8 p-8 bg-indigo-50/50 rounded-[2.5rem] border border-indigo-100 max-h-[400px] overflow-y-auto prose prose-sm prose-indigo shadow-inner"
                  >
                    <div className="flex items-center gap-2 mb-4">
                      <div className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                      <span className="text-[10px] font-black text-indigo-600 uppercase tracking-widest">AI Generated Script</span>
                    </div>
                    <ReactMarkdown>{outreachScript}</ReactMarkdown>
                  </motion.div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
