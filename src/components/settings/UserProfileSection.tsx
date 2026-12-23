import React, { useState } from 'react';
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

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) return;

    // Only what was changed: a field this page could not load shows as empty,
    // and sending it back would erase the stored value (or, for a user name
    // never set, fail the whole save).
    const changed: Partial<Profile> = {};
    if (formData.fullName !== (profile?.username || ''))
      changed.username = formData.fullName;
    if (formData.organization !== (profile?.organization || ''))
      changed.organization = formData.organization;
    if (formData.bio !== (profile?.bio || '')) changed.bio = formData.bio;

    setLoading(true);
    try {
      if (Object.keys(changed).length > 0) {
        await apiClient.updateUserProfile(changed);
        onSaved?.(changed);
        // The profile page reads the profile from AuthContext. The save is
        // done whether or not this works, so it must not report a failure.
        void refreshProfile().catch((error: unknown) =>
          logger.warn('Profile saved, but not reloaded:', error)
        );
      }

      toast.success(t('settings.profileUpdated'));
    } catch (error: unknown) {
      logger.error('Error saving profile:', error);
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
