import React from "react";
import { Routes, Route, Outlet } from "react-router-dom";
import Home from "./pages/Home";
import FilamentDetail from "./pages/FilamentDetail";
import FilamentForm from "./pages/FilamentForm";
import LogsPage from "./pages/LogsPage";
import Header from "./components/Header";

function App() {
  return (
    <Routes>
      {/* Home renders its own header, with the location switch and search inside */}
      <Route path="/" element={<Home />} />
      <Route
        element={
          <>
            <Header />
            <Outlet />
          </>
        }
      >
        <Route path="/filament/:id" element={<FilamentDetail />} />
        <Route path="/filament/:id/edit" element={<FilamentForm />} />
        <Route path="/add" element={<FilamentForm />} />
        <Route path="/logs" element={<LogsPage />} />
      </Route>
    </Routes>
  );
}

export default App;
