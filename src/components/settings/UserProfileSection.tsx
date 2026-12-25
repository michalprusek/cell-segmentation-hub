import React, { useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import apiClient from '@/lib/api';
import { useLanguage, useAuth } from '@/contexts/exports';
import { Profile, getErrorMessage } from '@/types';
import { logger } from '@/lib/logger';

interface UserProfileSectionProps {
  userId: string;
  profile: Profile | null;
  /** The saved fields. The page keeps its own copy of the profile and fills
   *  this form from it again after a change of tab. */
  onSaved?: (saved: Partial<Profile>) => void;
}

const UserProfileSection = ({
  userId,
  profile,
  onSaved,
}: UserProfileSectionProps) => {
  const { t } = useLanguage();
  const { refreshProfile } = useAuth();

  const [formData, setFormData] = useState({
    fullName: profile?.username || '',
    organization: profile?.organization || '',
    bio: profile?.bio || '',
  });
  const [loading, setLoading] = useState(false);
  // Fields sent in a save that got no answer. The server may hold either
  // value, so the next save sends them again even when they look unchanged.
  const unconfirmed = useRef(new Set<'username' | 'organization' | 'bio'>());

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return;

    // Only what was changed: a field this page could not load shows as empty,
    // and sending it back would erase the stored value (or, for a user name
    // never set, fail the whole save).
    const current = {
      username: formData.fullName,
      organization: formData.organization,
      bio: formData.bio,
    };
    const changed: Partial<typeof current> = {};
    for (const key of ['username', 'organization', 'bio'] as const) {
      if (
        current[key] !== (profile?.[key] || '') ||
        unconfirmed.current.has(key)
      )
        changed[key] = current[key];
    }

    setLoading(true);
    try {
      if (Object.keys(changed).length > 0) {
        await apiClient.updateUserProfile(changed);
        unconfirmed.current.clear();
        onSaved?.(changed);
        // The profile page reads the profile from AuthContext. The save is
        // done whether or not this works, so it must not report a failure.
        void refreshProfile({ silent: true }).catch((error: unknown) =>
          logger.warn('Profile saved, but not reloaded:', error)
        );
      }

      toast.success(t('settings.profileUpdated'));
    } catch (error: unknown) {
      logger.error('Error saving profile:', error);
      // A 4xx is an answer: nothing was stored.
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      if (!status || status >= 500)
        for (const key of ['username', 'organization', 'bio'] as const)
          if (key in changed) unconfirmed.current.add(key);
      const errorMessage =
        getErrorMessage(error, t) || t('errors.operations.updateProfile');
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSaveProfile}>
      <div className="space-y-6">
        <div className="space-y-4">
          <h3 className="text-lg font-medium">{t('settings.personal')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="fullName">{t('settings.fullName')}</Label>
              <Input
                id="fullName"
                value={formData.fullName}
                onChange={e =>
                  setFormData({ ...formData, fullName: e.target.value })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="organization">{t('settings.organization')}</Label>
              <Input
                id="organization"
                value={formData.organization}
                onChange={e =>
                  setFormData({ ...formData, organization: e.target.value })
                }
              />
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <h3 className="text-lg font-medium">{t('settings.bio')}</h3>
          <div className="space-y-2">
            <Input
              id="bio"
              value={formData.bio}
              onChange={e => setFormData({ ...formData, bio: e.target.value })}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={loading}>
            {loading ? t('settings.savingChanges') : t('settings.saveChanges')}
          </Button>
        </div>
      </div>
    </form>
  );
};

export default UserProfileSection;
