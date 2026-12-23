import React, { useEffect, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';
import AccountSection from '@/components/settings/AccountSection';
import AppearanceSection from '@/components/settings/AppearanceSection';
import ApiKeysSection from '@/components/settings/ApiKeysSection';
import UserProfileSection from '@/components/settings/UserProfileSection';
import { useLanguage, useAuth } from '@/contexts/exports';
import { motion } from 'framer-motion';
import apiClient from '@/lib/api';
import { Profile } from '@/types';
// Note: Settings functionality now uses AuthContext and API client
import DashboardHeader from '@/components/DashboardHeader';
import { logger } from '@/lib/logger';

const Settings = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useLanguage();
  const { user } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  // Get tab from URL parameter, default to 'profile'
  // Whitelisted, not just defaulted-on-absent. `?tab=models` was a REAL route
  // until the model moved onto the project page — the header's model badge
  // linked to it — so bookmarks and history entries for it exist. Radix
  // renders no content for a value with no trigger, which would leave those
  // users on a Settings page with its tabs, none active and nothing below
  // them. An unknown value falls back to the same place an absent one does.
  const SETTINGS_TABS = ['profile', 'account', 'appearance', 'api'];
  const tabParam = searchParams.get('tab');
  const activeTab =
    tabParam && SETTINGS_TABS.includes(tabParam) ? tabParam : 'profile';

  // Handle tab change
  const handleTabChange = (value: string) => {
    setSearchParams({ tab: value });
  };

  useEffect(() => {
    const fetchProfile = async () => {
      if (!user) return;

      try {
        setLoading(true);
        // Fetch actual profile data from API
        const profileData = await apiClient.getUserProfile();
        setProfile(profileData);
      } catch (error) {
        logger.error('Error fetching profile:', error);
        // If profile fetch fails, use basic user data
        setProfile({
          id: user.id,
          email: user.email,
          username: user.username || '',
          organization: '',
          bio: '',
          public_profile: false,
          consentToMLTraining: false,
          consentToAlgorithmImprovement: false,
          consentToFeatureDevelopment: false,
          consentUpdatedAt: undefined,
        });
      } finally {
        setLoading(false);
      }
    };

    fetchProfile();
  }, [user]);

  return (
    <motion.div
      className="min-h-screen bg-gradient-to-b from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
    >
      <DashboardHeader />
      <div className="container mx-auto px-4 py-8">
        <div className="mb-6 flex items-center">
          <Button
            variant="ghost"
            size="sm"
            className="mr-4"
            onClick={() => navigate(-1)}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t('common.back')}
          </Button>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white dark:text-gray-100">
            {t('settings.pageTitle')}
          </h1>
        </div>

        {!loading && (
          <Tabs
            value={activeTab}
            onValueChange={handleTabChange}
            className="w-full"
          >
            <TabsList className="mb-8 grid w-full grid-cols-4">
              <TabsTrigger value="profile">{t('settings.profile')}</TabsTrigger>
              <TabsTrigger value="account">{t('settings.account')}</TabsTrigger>
              <TabsTrigger value="appearance">
                {t('settings.appearance')}
              </TabsTrigger>
              <TabsTrigger value="api">{t('settings.api')}</TabsTrigger>
            </TabsList>

            <TabsContent value="profile">
              {user && profile && (
                <UserProfileSection
                  userId={user.id}
                  profile={profile}
                  onSaved={saved =>
                    setProfile(current => current && { ...current, ...saved })
                  }
                />
              )}
            </TabsContent>

            <TabsContent value="account">
              <AccountSection />
            </TabsContent>

            <TabsContent value="appearance">
              <AppearanceSection />
            </TabsContent>

            <TabsContent value="api">
              <ApiKeysSection />
            </TabsContent>
          </Tabs>
        )}

        {loading && (
          <div className="flex justify-center items-center h-64">
            <span className="text-gray-500">{t('common.loading')}</span>
          </div>
        )}
      </div>
    </motion.div>
  );
};

export default Settings;
