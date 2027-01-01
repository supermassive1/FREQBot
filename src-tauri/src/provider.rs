use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum ProviderId {
    YouTubeMusic,
    Spotify,
    AppleMusic,
    AmazonMusic,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum ProviderAvailability {
    Active,
    InDevelopment,
    ComingSoon,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProviderSummary {
    pub id: ProviderId,
    pub name: &'static str,
    pub subtitle: &'static str,
    pub availability: ProviderAvailability,
}

pub fn catalog_providers() -> Vec<ProviderSummary> {
    vec![
        ProviderSummary {
            id: ProviderId::YouTubeMusic,
            name: "YouTube Music",
            subtitle: "Library OAuth + Headless Audio Session",
            availability: ProviderAvailability::Active,
        },
        ProviderSummary {
            id: ProviderId::Spotify,
            name: "Spotify",
            subtitle: "OAuth PKCE Account Sign-In & Library Sync (In Development)",
            availability: ProviderAvailability::InDevelopment,
        },
        ProviderSummary {
            id: ProviderId::AppleMusic,
            name: "Apple Music",
            subtitle: "MusicKit Library & Streaming",
            availability: ProviderAvailability::ComingSoon,
        },
        ProviderSummary {
            id: ProviderId::AmazonMusic,
            name: "Amazon Music",
            subtitle: "Amazon Music HD & Library Sync",
            availability: ProviderAvailability::ComingSoon,
        },
    ]
}
