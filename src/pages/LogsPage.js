import { Link } from "react-router-dom";
import { useFilaments } from "../hooks/useFilaments";
import { useLogs } from "../hooks/useLogs";
import Dashboard from "../components/Dashboard";
import UsageChart from "../components/UsageChart";
import Log from "../components/Log";
import "../components/Logs.css";

// Full history with editing, plus the charts that used to sit on the home page.
function LogsPage() {
  const { filaments } = useFilaments();
  const { logs } = useLogs();

  return (
    <div className="page">
      <Link to="/">← Powrót</Link>
      <div className="layout">
        <section className="spools panel" aria-label="Logi">
          <div className="section-head">
            <h2>Logi</h2>
          </div>
          {logs.map((l) => (
            <Log key={l.id} log={l} filaments={filaments} />
          ))}
        </section>
        <aside className="sidebar">
          <div className="panel">
            <Dashboard filaments={filaments} />
          </div>
          <div className="panel">
            <UsageChart logs={logs} filaments={filaments} />
          </div>
        </aside>
      </div>
    </div>
  );
}

export default LogsPage;
