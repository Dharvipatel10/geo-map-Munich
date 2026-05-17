import { Component, OnInit } from '@angular/core';
import { HttpClient, HttpClientModule } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import * as L from 'leaflet';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, HttpClientModule],
  templateUrl: './app.html',
  styleUrls: ['./app.css']
})
export class AppComponent implements OnInit {
  private map!: L.Map;
  private markerLayerGroup!: L.LayerGroup;
  private fetchTimeout: any;
  private lastFetchedBounds: L.LatLngBounds | null = null;
  
  // FAILOVER INSTANCES: Reliable global public mirrors
  private overpassServers = [
    'https://overpass-api.de/api/interpreter',          // Server 1: Main Instance
    'https://overpass.kumi.systems/api/interpreter',    // Server 2: Backup High-Bandwidth
    'https://overpass.private.coffee/api/interpreter'   // Server 3: Backup
  ];
  private currentServerIndex = 0; // Tracks which server is being used
  
  // App State
  public liveLocations: any[] = [];
  public isLoading: boolean = false;
  
  public categories = [
    { id: 'garden', name: 'Gardens & Parks', icon: 'fa-tree', color: '#2e7d32', query: 'nwr["leisure"="park"]' },
    { id: 'museum', name: 'Museums', icon: 'fa-museum', color: '#0288d1', query: 'nwr["tourism"="museum"]' },
    { id: 'station', name: 'Transit (Hbf)', icon: 'fa-train', color: '#f57c00', query: 'nwr["railway"="station"]' },
    { id: 'university', name: 'Universities', icon: 'fa-graduation-cap', color: '#673ab7', query: 'nwr["amenity"="university"]' },
    { id: 'praxis', name: 'Praxis (Doctors)', icon: 'fa-user-md', color: '#e91e63', query: 'nwr["amenity"="doctors"]' },
    { id: 'klinikum', name: 'Klinikum (Hospitals)', icon: 'fa-hospital', color: '#d32f2f', query: 'nwr["amenity"="hospital"]' }
  ];
  
  public activeCategoryId: string = 'garden';

  constructor(private http: HttpClient) {}

  ngOnInit(): void {
    setTimeout(() => {
      this.initMap();
      this.fetchRealTimeData();
    }, 100);
  }

  private initMap(): void {
    this.map = L.map('map', {
      center: [48.1374, 11.5755], // Center of Munich
      zoom: 14,
      minZoom: 12,
      maxZoom: 18
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors'
    }).addTo(this.map);

    this.markerLayerGroup = L.layerGroup().addTo(this.map);

    this.map.on('moveend', () => {
      this.debounceFetch();
    });
  }

  private debounceFetch(): void {
    if (this.fetchTimeout) {
      clearTimeout(this.fetchTimeout);
    }
    this.fetchTimeout = setTimeout(() => {
      this.fetchRealTimeData();
    }, 400);
  }

  public switchCategory(categoryId: string): void {
    this.activeCategoryId = categoryId;
    this.lastFetchedBounds = null; // Clear cache on manual switch
    this.fetchRealTimeData();
  }

  private fetchRealTimeData(): void {
    if (!this.map) return;

    const bounds = this.map.getBounds();

    if (this.lastFetchedBounds) {
      const latDiff = Math.abs(bounds.getCenter().lat - this.lastFetchedBounds.getCenter().lat);
      const lonDiff = Math.abs(bounds.getCenter().lng - this.lastFetchedBounds.getCenter().lng);
      if (latDiff < 0.005 && lonDiff < 0.005) {
        return; 
      }
    }

    this.isLoading = true;
    this.lastFetchedBounds = bounds;
    
    const bbox = `${bounds.getSouth()},${bounds.getWest()},${bounds.getNorth()},${bounds.getEast()}`;
    const targetCategory = this.categories.find(c => c.id === this.activeCategoryId);
    if (!targetCategory) return;

    // Added a relaxed timeout parameters rule inside the query (25s) to allow servers more time to think
    const overpassQuery = `[out:json][timeout:25];${targetCategory.query}(${bbox});out tags center qt;`;
    
    // Select the current operational server instance URL
    const activeBaseUrl = this.overpassServers[this.currentServerIndex];
    const apiUrl = `${activeBaseUrl}?data=${encodeURIComponent(overpassQuery)}`;

    this.http.get(apiUrl).subscribe({
      next: (response: any) => {
        this.liveLocations = response.elements
          .filter((el: any) => el.tags && el.tags.name)
          .map((el: any) => {
            return {
              ...el,
              lat: el.lat || el.center?.lat,
              lon: el.lon || el.center?.lon
            };
          })
          .filter((el: any) => el.lat && el.lon);

        this.renderMarkers(targetCategory);
        this.isLoading = false;
      },
      error: (err) => {
        console.warn(`Server execution failed (${activeBaseUrl}). Attempting failover routine...`, err);
        this.handleServerFailover();
      }
    });
  }

  // FAILOVER ENGINE: If a server drops or times out, seamlessly move to the next backup server array pointer
  private handleServerFailover(): void {
    this.currentServerIndex = (this.currentServerIndex + 1) % this.overpassServers.length;
    console.log(`Swapping routing gateway target pointer to Server Instance Index: ${this.currentServerIndex}`);
    
    // Clear bounds caching requirement so the retry executes immediately on the new target mirror
    this.lastFetchedBounds = null;
    
    // Retry the fetch routine with the alternate backup mirror choice
    this.fetchRealTimeData();
  }

  private renderMarkers(category: any): void {
    this.markerLayerGroup.clearLayers();

    this.liveLocations.forEach((spot) => {
      const htmlIcon = `
        <div style="
          background-color: ${category.color}; 
          color: white; 
          width: 32px; 
          height: 32px; 
          border-radius: 50%; 
          display: flex; 
          align-items: center; 
          justify-content: center; 
          border: 2px solid white; 
          box-shadow: 0 3px 8px rgba(0,0,0,0.3);
          font-size: 14px;">
          <i class="fas ${category.icon}"></i>
        </div>`;

      const customIcon = L.divIcon({
        className: 'live-infrastructure-marker',
        html: htmlIcon,
        iconSize: [32, 32],
        iconAnchor: [16, 16]
      });

      const marker = L.marker([spot.lat, spot.lon], { icon: customIcon });

      marker.bindPopup(`
        <div style="font-family: Arial, sans-serif; padding: 5px;">
          <strong style="color: ${category.color}; font-size: 14px;">${spot.tags.name}</strong><br/>
          <span style="font-size: 11px; color: #666; text-transform: uppercase; font-weight: bold;">${category.name}</span>
          ${spot.tags['addr:street'] ? `<p style="margin: 5px 0 0 0; font-size: 12px;">📍 ${spot.tags['addr:street']} ${spot.tags['addr:housenumber'] || ''}</p>` : ''}
        </div>
      `);

      this.markerLayerGroup.addLayer(marker);
    });
  }

  public focusOnSpot(lat: any, lon: any): void {
    if (!this.map) return;

    const parsedLat = parseFloat(lat);
    const parsedLon = parseFloat(lon);

    if (isNaN(parsedLat) || isNaN(parsedLon)) return;

    this.map.stop();
    this.map.invalidateSize();

    this.map.flyTo([parsedLat, parsedLon], 16, { 
      animate: true, 
      duration: 1.2,
      noMoveStart: true 
    });
  }
}