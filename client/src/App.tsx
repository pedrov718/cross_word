import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { CrosswordBuilderPage } from "./components/CrosswordBuilderPage";
import { CrosswordPlayer } from "./components/CrosswordPlayer";
import { OwnerPortal } from "./components/OwnerPortal";
import { PuzzleArchive } from "./components/PuzzleArchive";

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<CrosswordPlayer />} />
        <Route path="/p/:slug" element={<CrosswordPlayer />} />
        <Route path="/archive" element={<PuzzleArchive />} />
        <Route path="/create" element={<CrosswordBuilderPage />} />
        <Route path="/edit/:slug" element={<CrosswordBuilderPage />} />
        <Route path="/owner" element={<OwnerPortal />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
};
