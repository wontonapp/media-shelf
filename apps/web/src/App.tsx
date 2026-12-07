import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'

import { Shell } from './components/shell'
import { AudioProvider } from './player/audio'
import { SourceProvider } from './lib/source'
import { ThemeProvider } from './lib/theme'
import { ToastProvider } from './lib/toast'
import { LoadingBlock } from './components/feedback'

const PhotosView = lazy(() => import('./views/photos-view').then((m) => ({ default: m.PhotosView })))
const FilesView = lazy(() => import('./views/files-view').then((m) => ({ default: m.FilesView })))
const MusicView = lazy(() => import('./views/music-view').then((m) => ({ default: m.MusicView })))
const VideoView = lazy(() => import('./views/video-view').then((m) => ({ default: m.VideoView })))
const VideoDetailView = lazy(() => import('./views/video-detail-view').then((m) => ({ default: m.VideoDetailView })))

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <SourceProvider>
          <AudioProvider>
            <Routes>
              <Route element={<Shell />}>
                <Route index element={<Navigate to="/photos" replace />} />
                <Route path="/photos" element={<Suspense fallback={<LoadingBlock />}><PhotosView /></Suspense>} />
                <Route path="/files/*" element={<Suspense fallback={<LoadingBlock />}><FilesView /></Suspense>} />
                <Route path="/music" element={<Suspense fallback={<LoadingBlock />}><MusicView /></Suspense>} />
                <Route path="/video" element={<Suspense fallback={<LoadingBlock />}><VideoView /></Suspense>} />
                <Route path="/video/:id64" element={<Suspense fallback={<LoadingBlock />}><VideoDetailView /></Suspense>} />
                <Route path="*" element={<Navigate to="/photos" replace />} />
              </Route>
            </Routes>
          </AudioProvider>
        </SourceProvider>
      </ToastProvider>
    </ThemeProvider>
  )
}
