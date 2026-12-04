import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { CrosswordPlayer } from "./components/CrosswordPlayer";
import { OwnerPortal } from "./components/OwnerPortal";

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<CrosswordPlayer />} />
        <Route path="/p/:slug" element={<CrosswordPlayer />} />
        <Route path="/owner" element={<OwnerPortal />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
};
