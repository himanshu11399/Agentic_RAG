import { useEffect, useRef } from "react";
import { Sparkles, Bot, ShieldCheck, Cpu } from "lucide-react";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  baseAlpha: number;
  pulseSpeed: number;
  pulsePhase: number;
}

export default function AuthBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mouseRef = useRef<{ x: number; y: number; active: boolean }>({
    x: -1000,
    y: -1000,
    active: false,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animationFrameId: number;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };

    window.addEventListener("resize", handleResize);

    const colors = [
      "99, 102, 241", // indigo
      "56, 189, 248", // sky
      "168, 85, 247", // purple
      "16, 185, 129", // emerald
      "236, 72, 153", // pink
    ];

    const particleCount = Math.min(Math.floor((width * height) / 16000), 75);
    const particles: Particle[] = [];

    for (let i = 0; i < particleCount; i++) {
      const color = colors[Math.floor(Math.random() * colors.length)];
      const baseAlpha = Math.random() * 0.45 + 0.25;
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.65,
        vy: (Math.random() - 0.5) * 0.65,
        radius: Math.random() * 2.2 + 1.2,
        color,
        alpha: baseAlpha,
        baseAlpha,
        pulseSpeed: Math.random() * 0.02 + 0.01,
        pulsePhase: Math.random() * Math.PI * 2,
      });
    }

    const handleMouseMove = (e: MouseEvent) => {
      mouseRef.current.x = e.clientX;
      mouseRef.current.y = e.clientY;
      mouseRef.current.active = true;
    };

    const handleMouseLeave = () => {
      mouseRef.current.active = false;
      mouseRef.current.x = -1000;
      mouseRef.current.y = -1000;
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseleave", handleMouseLeave);

    const maxDistance = 135;
    const mouseRadius = 160;

    const render = () => {
      ctx.clearRect(0, 0, width, height);

      // Draw particle connections
      for (let i = 0; i < particles.length; i++) {
        const p1 = particles[i];

        // Move particle
        p1.x += p1.vx;
        p1.y += p1.vy;

        // Bounce from walls
        if (p1.x < 0) {
          p1.x = 0;
          p1.vx *= -1;
        } else if (p1.x > width) {
          p1.x = width;
          p1.vx *= -1;
        }
        if (p1.y < 0) {
          p1.y = 0;
          p1.vy *= -1;
        } else if (p1.y > height) {
          p1.y = height;
          p1.vy *= -1;
        }

        // Pulse alpha
        p1.pulsePhase += p1.pulseSpeed;
        p1.alpha = p1.baseAlpha + Math.sin(p1.pulsePhase) * 0.15;

        // Mouse interaction
        if (mouseRef.current.active) {
          const dxMouse = mouseRef.current.x - p1.x;
          const dyMouse = mouseRef.current.y - p1.y;
          const distMouse = Math.sqrt(dxMouse * dxMouse + dyMouse * dyMouse);
          if (distMouse < mouseRadius) {
            const force = (1 - distMouse / mouseRadius) * 0.08;
            p1.x -= dxMouse * force;
            p1.y -= dyMouse * force;

            // Draw line to mouse
            const mouseAlpha = (1 - distMouse / mouseRadius) * 0.35;
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(mouseRef.current.x, mouseRef.current.y);
            ctx.strokeStyle = `rgba(99, 102, 241, ${mouseAlpha})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        // Draw connections between particles
        for (let j = i + 1; j < particles.length; j++) {
          const p2 = particles[j];
          const dx = p1.x - p2.x;
          const dy = p1.y - p2.y;
          const dist = Math.sqrt(dx * dx + dy * dy);

          if (dist < maxDistance) {
            const lineAlpha = (1 - dist / maxDistance) * 0.22;
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.strokeStyle = `rgba(${p1.color}, ${lineAlpha})`;
            ctx.lineWidth = 0.8;
            ctx.stroke();
          }
        }

        // Draw glowing particle
        ctx.beginPath();
        ctx.arc(p1.x, p1.y, p1.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${p1.color}, ${Math.max(0.1, p1.alpha)})`;
        ctx.shadowBlur = 10;
        ctx.shadowColor = `rgba(${p1.color}, 0.8)`;
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      animationFrameId = requestAnimationFrame(render);
    };

    render();

    return () => {
      cancelAnimationFrame(animationFrameId);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseleave", handleMouseLeave);
    };
  }, []);

  return (
    <div className="auth-background-layer" aria-hidden="true">
      {/* Dynamic Animated Canvas for Particles & Constellations */}
      <canvas ref={canvasRef} className="auth-particle-canvas" />

      {/* Cyber Grid with animated sweep */}
      <div className="auth-cyber-grid" />

      {/* Ambient Morphing Fluid Aurora Blobs */}
      <div className="aurora-blob aurora-blob-1" />
      <div className="aurora-blob aurora-blob-2" />
      <div className="aurora-blob aurora-blob-3" />
      <div className="aurora-blob aurora-blob-4" />

      {/* Radial vignette mask for dramatic depth */}
      <div className="auth-vignette-overlay" />

      {/* Ambient Floating Micro Badges with Gentle 3D Drift */}
      <div className="floating-badge badge-pos-1">
        <Sparkles className="floating-badge-icon icon-cyan" size={15} />
        <span>LangGraph Multi-Agent</span>
      </div>

      <div className="floating-badge badge-pos-2">
        <Cpu className="floating-badge-icon icon-purple" size={15} />
        <span>Semantic Vector RAG</span>
      </div>

      <div className="floating-badge badge-pos-3">
        <Bot className="floating-badge-icon icon-emerald" size={15} />
        <span>Autonomous Reasoning</span>
      </div>

      <div className="floating-badge badge-pos-4">
        <ShieldCheck className="floating-badge-icon icon-indigo" size={15} />
        <span>Enterprise Encrypted</span>
      </div>
    </div>
  );
}
