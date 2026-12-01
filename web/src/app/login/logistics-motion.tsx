import { ClipboardCheck, Container, PackageCheck, Warehouse } from "lucide-react";

const stops = [
    { label: "Arrival", Icon: Container },
    { label: "Unloading", Icon: Warehouse },
    { label: "Processed", Icon: ClipboardCheck },
];

export default function LogisticsMotion() {
    return (
        <div className="login-motion-scene" aria-hidden="true">
            <style>{`/* Login cargo route */
.login-motion-scene {
  overflow: hidden;
  padding: clamp(16px, 4vw, 32px);
  border: 1px solid #8cbcff35;
  border-radius: 24px;
  background:
    radial-gradient(ellipse at 88% 0%, #20466f 0%, transparent 65%),
    repeating-linear-gradient(90deg, #9ac5fd0e 0 1px, transparent 1px 24px),
    repeating-linear-gradient(0deg, #9ac5fd0e 0 1px, transparent 1px 24px),
    #0c1a2c;
  box-shadow: 0 20px 44px -24px #050c18;
}

.login-motion-corridor { position: relative; padding-top: 60px; }

.login-motion-track {
  position: absolute;
  top: 29px;
  inset-inline: calc(100% / 6);
  height: 2px;
  background: #6586ac55;
}

.login-motion-trace {
  height: 100%;
  background: linear-gradient(90deg, #629ef9, #ffd38a);
  transform-origin: left;
  animation: login-motion-trace 4s cubic-bezier(.32, 0, .2, 1) both;
}

.login-motion-cargo {
  position: absolute;
  inset: -19px 0 auto;
  height: 40px;
  display: flex;
  justify-content: flex-end;
  color: #17283e;
  pointer-events: none;
  animation: login-motion-cargo-travel 4s cubic-bezier(.32, 0, .2, 1) both;
}

.login-motion-cargo svg {
  box-sizing: content-box;
  padding: 9px;
  border-radius: 12px;
  background: #ffd38a;
  box-shadow: 0 0 24px #ffbf6466;
  transform: translateX(50%);
}

.login-motion-stops { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; }

.login-motion-stop {
  display: grid;
  justify-items: center;
  gap: 8px;
  color: #d8e6f8;
  font-size: clamp(10px, 2.8vw, 13px);
  font-weight: 500;
}

.login-motion-station {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border: 1px solid #8cbcff4d;
  border-radius: 14px;
  background: #142941;
  color: #a9ceff;
  animation: login-motion-station-light .65s ease-out both;
}

.login-motion-stop:nth-child(2) .login-motion-station { animation-delay: 1.5s; }
.login-motion-stop:nth-child(3) .login-motion-station {
  animation-delay: 3.3s;
  color: #ffd38a;
  border-color: #ffd38a66;
}

@keyframes login-motion-cargo-travel {
  0% { transform: translateX(-100%); }
  39%, 48% { transform: translateX(-50%); }
  100% { transform: translateX(0); }
}

@keyframes login-motion-trace {
  0% { transform: scaleX(0); }
  39%, 48% { transform: scaleX(.5); }
  100% { transform: scaleX(1); }
}

@keyframes login-motion-station-light {
  0%, 100% { box-shadow: 0 0 0 0 transparent; }
  45% { box-shadow: 0 0 0 5px #8cbcff30; }
}

@media (prefers-reduced-motion: reduce) {
  .login-motion-trace, .login-motion-cargo, .login-motion-station { animation: none; }
}

`}</style>
            <div className="login-motion-corridor">
                <div className="login-motion-track">
                    <div className="login-motion-trace" />
                    <div className="login-motion-cargo"><PackageCheck size={22} strokeWidth={1.6} /></div>
                </div>
                <div className="login-motion-stops">
                    {stops.map(({ label, Icon }) => (
                        <div className="login-motion-stop" key={label}>
                            <div className="login-motion-station"><Icon size={22} strokeWidth={1.5} /></div>
                            <span>{label}</span>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
