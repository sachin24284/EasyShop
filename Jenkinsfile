// EasyShop CI pipeline (matches the architecture diagram):
// GitHub -> OWASP dependency check -> SonarQube + quality gate -> Trivy fs scan
//        -> Docker build -> Trivy image scan -> push to Docker Hub -> trigger EasyShop-CD job.
pipeline {
  agent any
  options { timestamps(); disableConcurrentBuilds() }

  environment {
    DOCKER_USER = 'sachin24284'
    REPO_URL    = 'https://github.com/sachin24284/EasyShop.git'
    TAG         = "1.${env.BUILD_NUMBER}"
    NOTIFY      = 'sachinbarkade01@gmail.com'
    SONAR_HOST_URL = 'http://sonarqube:9000'
  }

  stages {
    stage('Git: checkout') {
      steps {
        git url: env.REPO_URL, branch: 'main'
        script {
          // The CD job commits new image tags with [skip ci]; do not rebuild for those commits.
          def msg = sh(script: 'git log -1 --pretty=%s', returnStdout: true).trim()
          env.SKIP_CI = msg.contains('[skip ci]') ? 'true' : 'false'
          if (env.SKIP_CI == 'true') { currentBuild.description = 'Skipped: bot commit'; echo 'Skipping build (bot commit).' }
        }
      }
    }

    stage('Syntax check') {
      when { expression { env.SKIP_CI != 'true' } }
      steps {
        sh '''
          for s in auth products orders; do
            (cd services/$s && npm install --silent && npm test)
          done
        '''
      }
    }

    stage('OWASP: dependency check') {
      when { expression { env.SKIP_CI != 'true' } }
      steps {
        // NVD_API_KEY (optional, free from nvd.nist.gov) makes the first database download much faster
        sh '''
          mkdir -p reports
          dependency-check.sh --scan services --format HTML --format XML --out reports \
            --project EasyShop --failOnCVSS 11 ${NVD_API_KEY:+--nvdApiKey $NVD_API_KEY}
        '''
      }
      post { always { archiveArtifacts artifacts: 'reports/*', allowEmptyArchive: true } }
    }

    stage('SonarQube: analysis + quality gate') {
      when { expression { env.SKIP_CI != 'true' } }
      steps {
        withCredentials([string(credentialsId: 'sonar-token', variable: 'SONAR_TOKEN')]) {
          // qualitygate.wait=true makes the scanner fail this stage when the gate fails
          sh 'sonar-scanner -Dsonar.host.url=$SONAR_HOST_URL -Dsonar.token=$SONAR_TOKEN -Dsonar.qualitygate.wait=true'
        }
      }
    }

    stage('Trivy: filesystem scan') {
      when { expression { env.SKIP_CI != 'true' } }
      steps { sh 'trivy fs --exit-code 0 --severity HIGH,CRITICAL --no-progress .' }
    }

    stage('Docker: build images') {
      when { expression { env.SKIP_CI != 'true' } }
      steps {
        sh '''
          for s in auth products orders; do
            docker build -t $DOCKER_USER/easyshop-$s:$TAG services/$s
          done
          docker build -t $DOCKER_USER/easyshop-frontend:$TAG frontend
        '''
      }
    }

    stage('Trivy: image scan') {
      when { expression { env.SKIP_CI != 'true' } }
      steps {
        sh '''
          for s in auth products orders frontend; do
            trivy image --exit-code 1 --severity CRITICAL --ignore-unfixed --no-progress $DOCKER_USER/easyshop-$s:$TAG
          done
        '''
      }
    }

    stage('Docker: push to Docker Hub') {
      when { expression { env.SKIP_CI != 'true' } }
      steps {
        withCredentials([usernamePassword(credentialsId: 'dockerhub-cred', usernameVariable: 'DH_USER', passwordVariable: 'DH_PASS')]) {
          sh '''
            echo "$DH_PASS" | docker login -u "$DH_USER" --password-stdin
            for s in auth products orders frontend; do
              docker push $DOCKER_USER/easyshop-$s:$TAG
            done
          '''
        }
      }
    }
  }

  post {
    success {
      script {
        if (env.SKIP_CI != 'true') {
          build job: 'EasyShop-CD', wait: false, parameters: [string(name: 'IMAGE_TAG', value: env.TAG)]
        }
      }
    }
    failure {
      mail to: env.NOTIFY, from: env.NOTIFY,
        subject: "EasyShop CI #${env.BUILD_NUMBER} FAILED",
        body: "Job: ${env.JOB_NAME}\nBuild: #${env.BUILD_NUMBER}\nURL: ${env.BUILD_URL}\n"
    }
  }
}
