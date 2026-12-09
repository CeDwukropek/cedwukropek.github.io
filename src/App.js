import React, { useEffect, useState } from "react";
import { Routes, Route } from "react-router-dom";
import Home from "./pages/Home";
import FilamentDetail from "./pages/FilamentDetail";
import FilamentForm from "./pages/FilamentForm";
import Header from "./components/Header";

function App() {
  const [darkMode, setDarkMode] = useState(
    localStorage.getItem("darkMode") === "true"
  );

  useEffect(() => {
    localStorage.setItem("darkMode", darkMode);
    document.body.className = darkMode ? "dark" : "";
  }, [darkMode]);

  return (
    <div>
      <Header darkMode={darkMode} setDarkMode={setDarkMode} />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/filament/:id" element={<FilamentDetail />} />
        <Route path="/filament/:id/edit" element={<FilamentForm />} />
        <Route path="/add" element={<FilamentForm />} />
      </Routes>
    </div>
  );
}

export default App;
