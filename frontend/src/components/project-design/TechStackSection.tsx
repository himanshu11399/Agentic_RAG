import React, { useState } from "react";
import {
  Search,
  Filter,
  CheckCircle2,
  FileCode2,
  ExternalLink,
  Boxes,
  Network,
  Zap,
  Database,
  Binary,
  BarChart3,
  Server,
  HardDrive,
  FileText,
  FileDown,
  ShieldCheck,
  Atom,
} from "lucide-react";
import {
  TECHNOLOGY_STACK,
  type TechnologyItem,
} from "../../data/architectureData";

interface TechStackSectionProps {
  onSelectTech?: (tech: TechnologyItem) => void;
}

const ICON_MAP: Record<string, React.ReactNode> = {
  Network: <Network size={20} className="text-indigo" />,
  Boxes: <Boxes size={20} className="text-blue" />,
  Zap: <Zap size={20} className="text-amber" />,
  Database: <Database size={20} className="text-cyan" />,
  Binary: <Binary size={20} className="text-purple" />,
  BarChart3: <BarChart3 size={20} className="text-emerald" />,
  Search: <Search size={20} className="text-sky" />,
  GitMerge: <Boxes size={20} className="text-pink" />,
  Server: <Server size={20} className="text-indigo" />,
  HardDrive: <HardDrive size={20} className="text-teal" />,
  FileText: <FileText size={20} className="text-amber" />,
  FileDown: <FileDown size={20} className="text-rose" />,
  ShieldCheck: <ShieldCheck size={20} className="text-emerald" />,
  Atom: <Atom size={20} className="text-cyan" />,
};

const CATEGORIES = [
  "All",
  "Orchestration & LLM",
  "Embeddings & Vectors",
  "Reranking & Search",
  "Backend & API",
  "Storage & Persistence",
  "Document Processing",
  "Auth & Security",
  "Frontend & UI",
];

export default function TechStackSection({ onSelectTech }: TechStackSectionProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const filteredTechnologies = TECHNOLOGY_STACK.filter((tech) => {
    const matchesCategory =
      selectedCategory === "All" || tech.category === selectedCategory;
    const matchesSearch =
      tech.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tech.purpose.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tech.integration.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="pd-section-container" id="tech-stack">
      <div className="pd-section-header">
        <div className="pd-section-badge">Verified Inventory</div>
        <h2 className="pd-section-title">Technology & Framework Stack</h2>
        <p className="pd-section-sub">
          14 verified frameworks, models, databases, and libraries powering the Agentic RAG system.
        </p>
      </div>

      {/* Filter and Search Bar */}
      <div className="pd-filter-bar">
        <div className="pd-search-input-wrap">
          <Search size={16} className="pd-search-icon" />
          <input
            type="text"
            placeholder="Search technologies, models, or frameworks..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pd-search-input"
          />
        </div>

        <div className="pd-category-pills">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`pd-cat-pill ${selectedCategory === cat ? "active" : ""}`}
              onClick={() => setSelectedCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Technologies Grid */}
      <div className="pd-tech-grid">
        {filteredTechnologies.map((tech) => (
          <div
            key={tech.id}
            className="pd-tech-card"
            onClick={() => onSelectTech && onSelectTech(tech)}
          >
            <div className="pd-tech-card-top">
              <div className="pd-tech-icon-box">
                {ICON_MAP[tech.iconName] || <Boxes size={20} />}
              </div>
              <div className="pd-tech-meta">
                <span className="pd-tech-cat">{tech.category}</span>
                <span className="pd-verified-badge">
                  <CheckCircle2 size={12} /> Verified
                </span>
              </div>
            </div>

            <h3 className="pd-tech-name">{tech.name}</h3>
            {tech.versionOrModel && (
              <span className="pd-model-tag">{tech.versionOrModel}</span>
            )}

            <p className="pd-tech-desc">{tech.purpose}</p>

            <div className="pd-tech-integration">
              <strong>Integration:</strong> {tech.integration}
            </div>

            <div className="pd-tech-footer">
              <FileCode2 size={13} className="text-slate" />
              <code className="pd-tech-file">{tech.sourceFile}</code>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
