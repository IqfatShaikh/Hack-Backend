import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Generates a salted bcrypt password hash for development seed users.
 *
 * @param {string} plainText
 * @returns {Promise<string>}
 */
const hashPassword = async (plainText) => {
  return bcrypt.hash(plainText, 12);
};

/**
 * Generates a deterministic SHA-256 hash for IoT device / refresh tokens.
 *
 * @param {string} token
 * @returns {string}
 */
const hashToken = (token) => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

async function main() {
  console.log('Starting AQUANEX Phase 1 database seed...');

  const summary = await prisma.$transaction(async (tx) => {
    // 1. Seed Development Sample Localities
    const localityDefs = [
      {
        name: 'Indiranagar Zone 4',
        description: 'Residential & commercial eastern distribution zone with smart flow meters.',
      },
      {
        name: 'Koramangala Block 3',
        description: 'High-density urban sector served by dual overhead reservoirs.',
      },
      {
        name: 'Whitefield Sector 2',
        description: 'Peri-urban tech corridor relying on mixed piped supply and emergency tankers.',
      },
    ];

    const localities = {};
    for (const loc of localityDefs) {
      localities[loc.name] = await tx.locality.upsert({
        where: { name: loc.name },
        update: { description: loc.description },
        create: loc,
      });
    }

    // 2. Seed Sample Users for All Four Roles
    const defaultPasswordHash = await hashPassword('Aquanex@123');

    const userDefs = [
      {
        name: 'Aarav Sharma',
        email: 'admin@aquanex.io',
        phone: '+919000000001',
        role: 'ADMIN',
        localityId: null,
      },
      {
        name: 'Meera Nair',
        email: 'head.indiranagar@aquanex.io',
        phone: '+919000000002',
        role: 'LOCALITY_HEAD',
        localityId: localities['Indiranagar Zone 4'].id,
      },
      {
        name: 'Rohan Kulkarni',
        email: 'head.koramangala@aquanex.io',
        phone: '+919000000003',
        role: 'LOCALITY_HEAD',
        localityId: localities['Koramangala Block 3'].id,
      },
      {
        name: 'Vikram Singh',
        email: 'team.indiranagar@aquanex.io',
        phone: '+919000000004',
        role: 'GROUND_TEAM',
        localityId: localities['Indiranagar Zone 4'].id,
      },
      {
        name: 'Suresh Babu',
        email: 'team.koramangala@aquanex.io',
        phone: '+919000000005',
        role: 'GROUND_TEAM',
        localityId: localities['Koramangala Block 3'].id,
      },
      {
        name: 'Ananya Verma',
        email: 'citizen.ananya@aquanex.io',
        phone: '+919000000006',
        role: 'CITIZEN',
        localityId: localities['Indiranagar Zone 4'].id,
      },
      {
        name: 'Karthik Reddy',
        email: 'citizen.karthik@aquanex.io',
        phone: '+919000000007',
        role: 'CITIZEN',
        localityId: localities['Whitefield Sector 2'].id,
      },
    ];

    const users = {};
    for (const user of userDefs) {
      users[user.email] = await tx.user.upsert({
        where: { email: user.email },
        update: {
          name: user.name,
          phone: user.phone,
          role: user.role,
          localityId: user.localityId,
          passwordHash: defaultPasswordHash,
          isActive: true,
        },
        create: {
          ...user,
          passwordHash: defaultPasswordHash,
        },
      });
    }

    // Link Locality Heads back to Localities
    await tx.locality.update({
      where: { id: localities['Indiranagar Zone 4'].id },
      data: { localityHeadId: users['head.indiranagar@aquanex.io'].id },
    });
    await tx.locality.update({
      where: { id: localities['Koramangala Block 3'].id },
      data: { localityHeadId: users['head.koramangala@aquanex.io'].id },
    });

    // 3. Seed Sensor Devices
    const sensorIndira = await tx.sensorDevice.upsert({
      where: { assetId: 'AQX-SENS-IND-001' },
      update: {
        deviceName: 'Indiranagar Main Valve Flow & Quality Node',
        localityId: localities['Indiranagar Zone 4'].id,
        isActive: true,
      },
      create: {
        deviceName: 'Indiranagar Main Valve Flow & Quality Node',
        deviceTokenHash: hashToken('dev-token-ind-001'),
        assetId: 'AQX-SENS-IND-001',
        localityId: localities['Indiranagar Zone 4'].id,
        latitude: '12.9783692',
        longitude: '77.6408356',
        isActive: true,
      },
    });

    const sensorKoramangala = await tx.sensorDevice.upsert({
      where: { assetId: 'AQX-SENS-KRM-002' },
      update: {
        deviceName: 'Koramangala Reservoir Pressure Node',
        localityId: localities['Koramangala Block 3'].id,
        isActive: true,
      },
      create: {
        deviceName: 'Koramangala Reservoir Pressure Node',
        deviceTokenHash: hashToken('dev-token-krm-002'),
        assetId: 'AQX-SENS-KRM-002',
        localityId: localities['Koramangala Block 3'].id,
        latitude: '12.9279232',
        longitude: '77.6271078',
        isActive: true,
      },
    });

    // 4. Seed Tanker Resources
    const tanker1 = await tx.tankerResource.upsert({
      where: { tankerName: 'AQX-TANKER-01' },
      update: {
        capacity: '10000.00',
        tankerType: 'POTABLE',
        localityId: localities['Indiranagar Zone 4'].id,
        availabilityStatus: 'DISPATCHED',
      },
      create: {
        tankerName: 'AQX-TANKER-01',
        capacity: '10000.00',
        tankerType: 'POTABLE',
        localityId: localities['Indiranagar Zone 4'].id,
        availabilityStatus: 'DISPATCHED',
      },
    });

    await tx.tankerResource.upsert({
      where: { tankerName: 'AQX-TANKER-02' },
      update: {
        capacity: '15000.00',
        tankerType: 'EMERGENCY',
        localityId: localities['Whitefield Sector 2'].id,
        availabilityStatus: 'AVAILABLE',
      },
      create: {
        tankerName: 'AQX-TANKER-02',
        capacity: '15000.00',
        tankerType: 'EMERGENCY',
        localityId: localities['Whitefield Sector 2'].id,
        availabilityStatus: 'AVAILABLE',
      },
    });

    // 5. Seed Operational Sample Records only once (idempotent guard)
    const existingIncidents = await tx.incident.count();
    if (existingIncidents === 0) {
      const now = new Date();

      await tx.sensorReading.createMany({
        data: [
          {
            deviceId: sensorIndira.id,
            parameter: 'PH',
            value: '7.2500',
            unit: 'pH',
            recordedAt: new Date(now.getTime() - 15 * 60 * 1000),
            source: 'MQTT',
          },
          {
            deviceId: sensorIndira.id,
            parameter: 'TURBIDITY',
            value: '1.1200',
            unit: 'NTU',
            recordedAt: new Date(now.getTime() - 10 * 60 * 1000),
            source: 'MQTT',
          },
          {
            deviceId: sensorKoramangala.id,
            parameter: 'PRESSURE',
            value: '2.8500',
            unit: 'bar',
            recordedAt: new Date(now.getTime() - 5 * 60 * 1000),
            source: 'HTTP_WEBHOOK',
          },
        ],
      });

      const incident = await tx.incident.create({
        data: {
          reporterId: users['citizen.ananya@aquanex.io'].id,
          localityId: localities['Indiranagar Zone 4'].id,
          category: 'PIPE_LEAK',
          description: 'Significant water leakage near 100 Feet Road junction causing pressure drop.',
          latitude: '12.9789000',
          longitude: '77.6412000',
          address: '100 Feet Road, Indiranagar Zone 4',
          source: 'CITIZEN_APP',
          priority: 'HIGH',
          status: 'ASSIGNED',
        },
      });

      await tx.incidentMedia.create({
        data: {
          incidentId: incident.id,
          mediaUrl: 'https://storage.aquanex.local/incidents/sample-pipe-leak.jpg',
          mediaType: 'IMAGE',
          mimeType: 'image/jpeg',
          fileSizeBytes: 245760,
          uploadedById: users['citizen.ananya@aquanex.io'].id,
        },
      });

      const assignment = await tx.assignment.create({
        data: {
          incidentId: incident.id,
          groundTeamId: users['team.indiranagar@aquanex.io'].id,
          assignedBy: users['head.indiranagar@aquanex.io'].id,
          taskStatus: 'ASSIGNED',
        },
      });

      const booking = await tx.tankerBooking.create({
        data: {
          citizenId: users['citizen.karthik@aquanex.io'].id,
          localityId: localities['Whitefield Sector 2'].id,
          deliveryAddress: 'Plot 42, ITPL Main Road, Whitefield Sector 2',
          latitude: '12.9850000',
          longitude: '77.7366000',
          requestedDate: new Date('2026-12-15'),
          requestedTime: new Date('1970-01-01T10:30:00.000Z'),
          quantity: '5000.00',
          reason: 'Scheduled pipeline maintenance interruption in sector.',
          status: 'DISPATCHED',
          allocatedTankerId: tanker1.id,
        },
      });

      await tx.statusHistory.createMany({
        data: [
          {
            recordType: 'INCIDENT',
            recordId: incident.id,
            oldStatus: null,
            newStatus: 'SUBMITTED',
            changedBy: users['citizen.ananya@aquanex.io'].id,
            note: 'Initial citizen report submitted.',
          },
          {
            recordType: 'INCIDENT',
            recordId: incident.id,
            oldStatus: 'SUBMITTED',
            newStatus: 'ASSIGNED',
            changedBy: users['head.indiranagar@aquanex.io'].id,
            note: 'Verified and dispatched to Indiranagar ground team.',
          },
          {
            recordType: 'ASSIGNMENT',
            recordId: assignment.id,
            oldStatus: null,
            newStatus: 'ASSIGNED',
            changedBy: users['head.indiranagar@aquanex.io'].id,
            note: 'Task assigned to Vikram Singh.',
          },
          {
            recordType: 'TANKER_BOOKING',
            recordId: booking.id,
            oldStatus: 'PENDING',
            newStatus: 'DISPATCHED',
            changedBy: users['admin@aquanex.io'].id,
            note: 'Allocated AQX-TANKER-01 for delivery.',
          },
        ],
      });

      await tx.notification.createMany({
        data: [
          {
            recipientId: users['team.indiranagar@aquanex.io'].id,
            title: 'New Pipe Leak Assignment',
            message: 'You have been assigned to Incident #' + incident.id + ' in Indiranagar Zone 4.',
            eventType: 'ASSIGNMENT_CREATED',
            relatedRecordId: assignment.id,
            isRead: false,
          },
          {
            recipientId: users['citizen.karthik@aquanex.io'].id,
            title: 'Water Tanker Dispatched',
            message: 'Tanker AQX-TANKER-01 has been dispatched for booking #' + booking.id + '.',
            eventType: 'TANKER_DISPATCHED',
            relatedRecordId: booking.id,
            isRead: false,
          },
        ],
      });
    }

    // Ensure a second locality assignment exists for cross-team isolation testing
    const assignmentCount = await tx.assignment.count();
    if (assignmentCount < 2) {
      const koramangalaIncident = await tx.incident.create({
        data: {
          reporterId: users['citizen.karthik@aquanex.io'].id,
          localityId: localities['Koramangala Block 3'].id,
          category: 'LOW_PRESSURE',
          description: 'Pressure drop reported along 80 Feet Road feeder line.',
          latitude: '12.9345000',
          longitude: '77.6264000',
          address: '80 Feet Road, Koramangala Block 3',
          source: 'CITIZEN_APP',
          priority: 'MEDIUM',
          status: 'ASSIGNED',
        },
      });

      await tx.assignment.create({
        data: {
          incidentId: koramangalaIncident.id,
          groundTeamId: users['team.koramangala@aquanex.io'].id,
          assignedBy: users['head.koramangala@aquanex.io'].id,
          taskStatus: 'ASSIGNED',
        },
      });
    }

    return {
      localities: Object.keys(localities).length,
      users: Object.keys(users).length,
    };
  });

  console.log('AQUANEX seed completed successfully:', summary);
}

main()
  .catch((error) => {
    console.error('Error seeding AQUANEX database:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
