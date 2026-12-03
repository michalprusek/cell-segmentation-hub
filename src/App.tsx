import { Toaster as Sonner } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Suspense } from 'react';
// Using lazyWithRetry for robust chunk loading with automatic retries
import { lazyWithRetry } from '@/lib/lazyWithRetry';
import { AuthProvider } from '@/contexts/AuthContext';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ModelProvider } from '@/contexts/ModelContext';
import WebSocketProvider from '@/contexts/WebSocketContext';
import ProtectedRoute from '@/components/ProtectedRoute';
import AdminRoute from '@/components/AdminRoute';
import ImpersonationBanner from '@/components/admin/ImpersonationBanner';
import { logger } from '@/lib/logger';
import ErrorBoundary from '@/components/ErrorBoundary';
import { ToastEventProvider } from '@/components/AuthToastProvider';
import { toast } from 'sonner';
import PageLoadingFallback from '@/components/PageLoadingFallback';
import ExportStateManager from '@/lib/exportStateManager';
import { ExportProvider } from '@/contexts/ExportContext';
import { UploadProvider } from '@/contexts/UploadContext';
import FloatingUploadProgress from '@/components/FloatingUploadProgress';

// Lazy load components with automatic retry mechanism for chunk load failures
const Index = lazyWithRetry(() => import('./pages/Index'), 'Index');
const SignIn = lazyWithRetry(() => import('./pages/SignIn'), 'SignIn');
const SignUp = lazyWithRetry(() => import('./pages/SignUp'), 'SignUp');
const ForgotPassword = lazyWithRetry(
  () => import('./pages/ForgotPassword'),
  'ForgotPassword'
);
const ResetPassword = lazyWithRetry(
  () => import('./pages/ResetPassword'),
  'ResetPassword'
);
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'), 'Dashboard');
const ProjectDetail = lazyWithRetry(
  () => import('./pages/ProjectDetail'),
  'ProjectDetail'
);
const SegmentationEditor = lazyWithRetry(
  () => import('./pages/segmentation/SegmentationEditor'),
  'SegmentationEditor'
);
const KymographEditor = lazyWithRetry(
  () => import('./pages/kymograph/KymographEditor'),
  'KymographEditor'
);
const SegmenterDashboard = lazyWithRetry(
  () => import('./pages/segmenter/SegmenterDashboard'),
  'SegmenterDashboard'
);
const SegmenterDatasetDetail = lazyWithRetry(
  () => import('./pages/segmenter/SegmenterDatasetDetail'),
  'SegmenterDatasetDetail'
);
const SegmenterEditor = lazyWithRetry(
  () => import('./pages/segmenter/editor/SegmenterEditor'),
  'SegmenterEditor'
);
const NotFound = lazyWithRetry(() => import('./pages/NotFound'), 'NotFound');
const Settings = lazyWithRetry(() => import('./pages/Settings'), 'Settings');
const Profile = lazyWithRetry(() => import('./pages/Profile'), 'Profile');
const TermsOfService = lazyWithRetry(
  () => import('./pages/TermsOfService'),
  'TermsOfService'
);
const PrivacyPolicy = lazyWithRetry(
  () => import('./pages/PrivacyPolicy'),
  'PrivacyPolicy'
);
const Documentation = lazyWithRetry(
  () => import('./pages/Documentation'),
  'Documentation'
);
const ProjectExport = lazyWithRetry(
  () => import('./pages/export/ProjectExport'),
  'ProjectExport'
);
const ShareAccept = lazyWithRetry(
  () => import('./pages/ShareAccept'),
  'ShareAccept'
);
const AutomatedEssays = lazyWithRetry(
  () => import('./pages/AutomatedEssays'),
  'AutomatedEssays'
);
const AdminUsers = lazyWithRetry(
  () => import('./pages/admin/AdminUsers'),
  'AdminUsers'
);

// Create a client for React Query
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 60000, // 1 minute (reduces unnecessary refetches)
    },
    mutations: {
      onError: (error: unknown) => {
        logger.error('Mutation error:', error);
        // Note: Cannot use t() here as this is outside LanguageProvider scope
        toast.error('Failed to update data. Please try again.');
      },
    },
  },
});

// Initialize export state manager
ExportStateManager.initialize();

const App = () => (
  <QueryClientProvider client={queryClient}>
    {/* The one toast outlet, above every provider: a provider that renders
        nothing for a while (ThemeProvider does, until it has a theme) would
        leave a toast fired meanwhile with no outlet. See
        components/ui/sonner.tsx. */}
    <Sonner />
    <TooltipProvider>
      <BrowserRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <AuthProvider>
          <WebSocketProvider>
            <UploadProvider>
              <ExportProvider>
                <ThemeProvider>
                  <LanguageProvider>
                    <ToastEventProvider>
                      <ModelProvider>
                        <ErrorBoundary fallback={null}>
                          <FloatingUploadProgress />
                        </ErrorBoundary>
                        <div className="app-container animate-fade-in">
                          {/* Above <Routes>, inside LanguageProvider: it must
                              be on EVERY page (impersonation is not scoped to
                              one route) and it needs t(). Sticky rather than
                              fixed, so it pushes the page down instead of
                              covering each page's own header. */}
                          <ErrorBoundary fallback={null}>
                            <ImpersonationBanner />
                          </ErrorBoundary>
                          <ErrorBoundary>
                            <Routes>
                              <Route
                                path="/"
                                element={
                                  <Suspense fallback={<PageLoadingFallback />}>
                                    <Index />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/sign-in"
                                element={
                                  <Suspense
                                    fallback={
                                      <PageLoadingFallback type="form" />
                                    }
                                  >
                                    <SignIn />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/sign-up"
                                element={
                                  <Suspense
                                    fallback={
                                      <PageLoadingFallback type="form" />
                                    }
                                  >
                                    <SignUp />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/forgot-password"
                                element={
                                  <Suspense
                                    fallback={
                                      <PageLoadingFallback type="form" />
                                    }
                                  >
                                    <ForgotPassword />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/reset-password"
                                element={
                                  <Suspense
                                    fallback={
                                      <PageLoadingFallback type="form" />
                                    }
                                  >
                                    <ResetPassword />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/documentation"
                                element={
                                  <Suspense fallback={<PageLoadingFallback />}>
                                    <Documentation />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/terms-of-service"
                                element={
                                  <Suspense fallback={<PageLoadingFallback />}>
                                    <TermsOfService />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/privacy-policy"
                                element={
                                  <Suspense fallback={<PageLoadingFallback />}>
                                    <PrivacyPolicy />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/share/accept/:token"
                                element={
                                  <Suspense fallback={<PageLoadingFallback />}>
                                    <ShareAccept />
                                  </Suspense>
                                }
                              />
                              <Route
                                path="/dashboard"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="dashboard" />
                                      }
                                    >
                                      <Dashboard />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/segmenter"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="dashboard" />
                                      }
                                    >
                                      <SegmenterDashboard />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/segmenter/:datasetId"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="dashboard" />
                                      }
                                    >
                                      <SegmenterDatasetDetail />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/segmenter/:datasetId/image/:imageId"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="editor" />
                                      }
                                    >
                                      <SegmenterEditor />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/project/:id"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="dashboard" />
                                      }
                                    >
                                      <ProjectDetail />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/segmentation/:projectId/:imageId"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="editor" />
                                      }
                                    >
                                      <SegmentationEditor />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/kymographs/:projectId/:videoId"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="editor" />
                                      }
                                    >
                                      <KymographEditor />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/project/:id/export"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={<PageLoadingFallback />}
                                    >
                                      <ProjectExport />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/settings"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="form" />
                                      }
                                    >
                                      <Settings />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />
                              <Route
                                path="/profile"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="form" />
                                      }
                                    >
                                      <Profile />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />

                              <Route
                                path="/automated-essays"
                                element={
                                  <ProtectedRoute>
                                    <Suspense
                                      fallback={<PageLoadingFallback />}
                                    >
                                      <AutomatedEssays />
                                    </Suspense>
                                  </ProtectedRoute>
                                }
                              />

                              <Route
                                path="/admin/users"
                                element={
                                  <AdminRoute>
                                    <Suspense
                                      fallback={
                                        <PageLoadingFallback type="dashboard" />
                                      }
                                    >
                                      <AdminUsers />
                                    </Suspense>
                                  </AdminRoute>
                                }
                              />

                              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                              <Route
                                path="*"
                                element={
                                  <Suspense fallback={<PageLoadingFallback />}>
                                    <NotFound />
                                  </Suspense>
                                }
                              />
                            </Routes>
                          </ErrorBoundary>
                        </div>
                      </ModelProvider>
                    </ToastEventProvider>
                  </LanguageProvider>
                </ThemeProvider>
              </ExportProvider>
            </UploadProvider>
          </WebSocketProvider>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
