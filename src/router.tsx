import { Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { RouteErrorScreen } from '@/components/config/ErrorScreen';
import { Skeleton } from '@/components/ui/States';
import { lazyRoute } from '@/lib/lazyRoute';

const AppShell = lazyRoute(() =>
  import('@/components/layout/AppShell').then((module) => ({ default: module.AppShell })),
);
const LandingPage = lazyRoute(() => import('@/pages/LandingPage'));
const LoginPage = lazyRoute(() => import('@/pages/LoginPage'));
const SignupPage = lazyRoute(() => import('@/pages/SignupPage'));
const OnboardingPage = lazyRoute(() => import('@/pages/OnboardingPage'));
const MarketplacePage = lazyRoute(() => import('@/pages/MarketplacePage'));
const GemDetailPage = lazyRoute(() => import('@/pages/GemDetailPage'));
const AuctionsPage = lazyRoute(() => import('@/pages/AuctionsPage'));
const SwapsPage = lazyRoute(() => import('@/pages/SwapsPage'));
const RedeemPage = lazyRoute(() => import('@/pages/RedeemPage'));
const ProfilePage = lazyRoute(() => import('@/pages/ProfilePage'));
const SellerPage = lazyRoute(() => import('@/pages/SellerPage'));
const GemLabPage = lazyRoute(() => import('@/pages/GemLabPage'));
const BankPage = lazyRoute(() => import('@/pages/BankPage'));
const CustodianPage = lazyRoute(() => import('@/pages/CustodianPage'));
const VerifyPage = lazyRoute(() => import('@/pages/VerifyPage'));
const AboutPage = lazyRoute(() => import('@/pages/AboutPage'));
const OpenSeaBuyersPage = lazyRoute(() => import('@/pages/OpenSeaBuyersPage'));
const GiftClaimPage = lazyRoute(() => import('@/pages/GiftClaimPage'));
const GiftCodeEntryPage = lazyRoute(() => import('@/pages/GiftCodeEntryPage'));
const RewardsPage = lazyRoute(() => import('@/pages/RewardsPage'));
const AddFundsPage = lazyRoute(() => import('@/pages/AddFundsPage'));
const PromoClaimPage = lazyRoute(() => import('@/pages/PromoClaimPage'));
const PacksPage = lazyRoute(() => import('@/pages/PacksPage'));
const PromotionsPage = lazyRoute(() => import('@/pages/PromotionsPage'));
const TokenPicturesPage = lazyRoute(() => import('@/pages/TokenPicturesPage'));
const AnalyticsPage = lazyRoute(() => import('@/pages/AnalyticsPage'));
const CanvaCallbackPage = lazyRoute(() => import('@/pages/CanvaCallbackPage'));
const NotFoundPage = lazyRoute(() => import('@/pages/NotFoundPage'));

function route(element: ReactNode) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-content p-8">
          <Skeleton className="h-64" />
        </div>
      }
    >
      {element}
    </Suspense>
  );
}

export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorScreen />,
    children: [
      { path: '/', element: route(<LandingPage />) },
      { path: '/login', element: route(<LoginPage />) },
      { path: '/signup', element: route(<SignupPage />) },
      { path: '/onboarding', element: route(<OnboardingPage />) },
      {
        element: route(<AppShell />),
        children: [
          { path: '/marketplace', element: route(<MarketplacePage />) },
          { path: '/gem/:gemId', element: route(<GemDetailPage />) },
          { path: '/auctions', element: route(<AuctionsPage />) },
          { path: '/swaps', element: route(<SwapsPage />) },
          { path: '/redeem', element: route(<RedeemPage />) },
          { path: '/profile', element: route(<ProfilePage />) },
          { path: '/rewards', element: route(<RewardsPage />) },
          { path: '/add-funds', element: route(<AddFundsPage />) },
          { path: '/seller', element: route(<SellerPage />) },
          { path: '/gemlab', element: route(<GemLabPage />) },
          { path: '/bank', element: route(<BankPage />) },
          { path: '/custodian', element: route(<CustodianPage />) },
          { path: '/promotions', element: route(<PromotionsPage />) },
          { path: '/token-pictures', element: route(<TokenPicturesPage />) },
          { path: '/analytics', element: route(<AnalyticsPage />) },
          // Deliberately absent from navigation. Non-members are shown the same
          // "not found" the API returns rather than a sign-in prompt.
          { path: '/verify', element: route(<VerifyPage />) },
          { path: '/about', element: route(<AboutPage />) },
          { path: '/opensea', element: route(<OpenSeaBuyersPage />) },
          // Where a printed gift card's QR code points. Public: the recipient may
          // have no account at all when they arrive, and the page's job is to show
          // them what the gift is before it asks them for anything.
          // The gift email says "enter this code at /gift", so that bare path has to
          // resolve to something. Without it the instruction landed on Not Found.
          { path: '/gift', element: route(<GiftCodeEntryPage />) },
          { path: '/gift/:code', element: route(<GiftClaimPage />) },
          // Where a promotional QR code points (/claim?code=FIRST100). Public, like /gift.
          { path: '/claim', element: route(<PromoClaimPage />) },
          // Discovery packs: shown to everyone, but opened only with a card's code.
          { path: '/packs', element: route(<PacksPage />) },
          { path: '/packs/:poolId', element: route(<PacksPage />) },
          // Canva's registered redirect URI. One fixed path, since Canva matches
          // the whole URL against the integration's settings.
          { path: '/canva/callback', element: route(<CanvaCallbackPage />) },
        ],
      },
      { path: '/app', element: <Navigate to="/marketplace" replace /> },
      { path: '*', element: route(<NotFoundPage />) },
    ],
  },
]);
