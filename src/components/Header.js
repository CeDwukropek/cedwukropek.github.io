import React from "react";
import { Link } from "react-router-dom";
import DarkModeToggle from "./DarkModeToggle";

function Header({ darkMode, setDarkMode }) {
  return (
    <header>
      <Link to="/">
        <h1>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="3.2" />
            <path d="M12 3v5.8M12 15.2V21" />
          </svg>
          <span className="header">Biblioteka Filamentów</span>
        </h1>
      </Link>
      <DarkModeToggle
        isDarkMode={darkMode}
        toggleDarkMode={() => setDarkMode(!darkMode)}
      />
    </header>
  );
}

export default Header;
