import { SignIn, SignUp } from "@clerk/react";
import { useState } from "react";
import { Sparkles, LogIn, UserPlus } from "lucide-react";
import AuthBackground from "./AuthBackground";
import "./AuthScreen.css";

export default function AuthScreen() {
  const [isSignUp, setIsSignUp] = useState(false);

  const clerkAppearance = {
    variables: {
      colorPrimary: "#6366f1",
      colorBackground: "transparent",
      colorInputBackground: "rgba(18, 22, 34, 0.8)",
      colorInputText: "#f8fafc",
      colorText: "#f8fafc",
      colorTextSecondary: "#94a3b8",
      colorNeutral: "#ffffff",
      borderRadius: "10px",
      fontFamily: "'Inter', sans-serif",
    },
    elements: {
      rootBox: "clerk-root",
      card: "clerk-custom-card",
      headerTitle: "clerk-custom-title",
      headerSubtitle: "clerk-custom-subtitle",
      socialButtonsBlockButton: "clerk-custom-social",
      socialButtonsBlockButtonText: "clerk-custom-social-text",
      dividerLine: "clerk-custom-divider-line",
      dividerText: "clerk-custom-divider-text",
      formFieldLabel: "clerk-custom-label",
      formFieldInput: "clerk-custom-input",
      formButtonPrimary: "clerk-custom-submit",
      footerActionText: "clerk-custom-footer-text",
      footerActionLink: "clerk-custom-footer-link",
      identityPreviewText: "clerk-custom-identity",
      identityPreviewEditButton: "clerk-custom-edit-btn",
    },
  };

  return (
    <main className="auth-page-wrapper">
      {/* Rich interactive canvas & animated aurora background */}
      <AuthBackground />

      {/* Centered Glassmorphic Content Card */}
      <div className="auth-content-container">
        {/* Brand Showcase Header */}
        <header className="auth-brand-showcase">
          <div className="auth-logo-badge" title="Agentic RAG">
            <Sparkles className="auth-logo-icon" size={26} />
          </div>

          <h1 className="auth-main-title">Agentic RAG</h1>
          <p className="auth-tagline">
            Next-generation autonomous AI assistant powered by LangGraph & hybrid vector retrieval.
          </p>

          <div className="auth-status-pill">
            <span className="status-dot" />
            <span>AI Multi-Agent System Active</span>
          </div>
        </header>

        {/* Mode Switcher Tabs */}
        <nav className="auth-mode-switcher" aria-label="Authentication mode selection">
          <button
            type="button"
            className={`mode-tab-btn ${!isSignUp ? "active" : ""}`}
            onClick={() => setIsSignUp(false)}
          >
            <LogIn size={15} />
            <span>Sign In</span>
          </button>
          <button
            type="button"
            className={`mode-tab-btn ${isSignUp ? "active" : ""}`}
            onClick={() => setIsSignUp(true)}
          >
            <UserPlus size={15} />
            <span>Create Account</span>
          </button>
        </nav>

        {/* Clerk Auth Card in Glass Shell */}
        <div className="auth-clerk-card-wrapper">
          <div className="auth-glass-box">
            {isSignUp ? (
              <SignUp
                appearance={clerkAppearance}
                routing="hash"
                signInUrl="#/sign-in"
              />
            ) : (
              <SignIn
                appearance={clerkAppearance}
                routing="hash"
                signUpUrl="#/sign-up"
              />
            )}
          </div>
        </div>

        {/* Minimal Footer */}
        <footer className="auth-page-footer">
          <span>Enterprise Grade Security</span>
          <span className="auth-footer-dot" />
          <span>Vector Search RAG</span>
          <span className="auth-footer-dot" />
          <span>v2.0</span>
        </footer>
      </div>
    </main>
  );
}
